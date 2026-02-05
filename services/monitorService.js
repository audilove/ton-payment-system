import TonWeb from 'tonweb';
import { fromNano } from '@ton/ton';
import config from '../config/config.js';
import { getTonClient } from './walletService.js';
import MonitoredAddress from '../models/MonitoredAddress.js';
import Transaction from '../models/Transaction.js';
import BlockCheckpoint from '../models/BlockCheckpoint.js';
import { hexToFriendlyAddress, normalizeAddress, toRawAddress } from '../utils/hexToFriendlyAddress.js';
import { bocHashToHex } from '../utils/bocHashToHex.js';
import { enqueueWebhook } from './webhookQueue.js';

let isMonitoring = false;
let monitorInterval = null;

const CHECKPOINT_KEY = 'masterchain';

/**
 * Block subscription service for monitoring transactions
 */
class BlockMonitor {
    constructor() {
        this.client = getTonClient();
        this.tonweb = new TonWeb(
            new TonWeb.HttpProvider(config.TON_API_ENDPOINT, { 
                apiKey: config.TON_API_KEY 
            })
        );
        this.lastProcessedBlock = 0;
        this.isProcessing = false;
        // When TON Center v3 is behind masterchain, "transactionsByMasterchainBlock" returns 404.
        // We must NOT advance checkpoints in that case, otherwise we'll skip blocks.
        this.cooldownUntil = 0;
        this.blockNotReadyBackoffMs = config.BLOCK_NOT_READY_BACKOFF_MS ?? 1500;
    }

    async loadCheckpoint() {
        // Backward-compatible: if there are many historical checkpoints, keep the latest seqno
        // but store it as a single "singleton" checkpoint document going forward.
        const latestHistorical = await BlockCheckpoint.findOne({}).sort({ seqno: -1 }).limit(1).lean();

        // Upsert singleton checkpoint from latest known value (or leave it to init logic if none).
        if (latestHistorical) {
            const latestSeqno = latestHistorical.seqno;
            const latestTxCount = latestHistorical.transactionCount ?? 0;
            const latestCheckedAt = latestHistorical.checkedAt ?? new Date();

            await BlockCheckpoint.deleteMany({});

            const singleton = await BlockCheckpoint.findOneAndUpdate(
                { key: CHECKPOINT_KEY },
                {
                    $set: {
                        key: CHECKPOINT_KEY,
                        seqno: latestSeqno,
                        transactionCount: latestTxCount,
                        checkedAt: latestCheckedAt,
                    }
                },
                { upsert: true, new: true, setDefaultsOnInsert: true }
            );

            return singleton.toObject();
        }

        const singleton = await BlockCheckpoint.findOne({ key: CHECKPOINT_KEY }).lean();
        return singleton;
    }

    async saveCheckpoint(seqno, transactionCount = 0) {
        await BlockCheckpoint.findOneAndUpdate(
            { key: CHECKPOINT_KEY },
            {
                $set: {
                    key: CHECKPOINT_KEY,
                    seqno,
                    transactionCount,
                    checkedAt: new Date(),
                }
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
    }

    /**
     * Initialize monitor with last processed block from database
     */
    async init() {
        try {
            const checkpoint = await this.loadCheckpoint();

            if (checkpoint) {
                this.lastProcessedBlock = checkpoint.seqno;
                console.log(`[MONITOR] Resuming from block ${this.lastProcessedBlock}`);
            } else {
                const masterchainInfo = await this.client.getMasterchainInfo();
                this.lastProcessedBlock = masterchainInfo.latestSeqno;
                console.log(`[MONITOR] Starting from current block ${this.lastProcessedBlock}`);

                // Persist initial singleton checkpoint so restarts don't fan out.
                await this.saveCheckpoint(this.lastProcessedBlock, 0);
            }
        } catch (error) {
            console.error('[MONITOR] Failed to initialize:', error.message);
            throw error;
        }
    }

    /**
     * Check if address is being monitored
     * Supports all address formats: raw (0:hex), bounceable (EQ...), non-bounceable (UQ...)
     * Returns monitored address record if found
     */
    async isMonitoredAddress(address) {
        try {
            if (!address) return null;
            
            // Normalize input address to canonical non-bounceable format
            const canonicalAddress = normalizeAddress(address);
            if (!canonicalAddress) return null;
            
            // Get raw format for additional search
            const rawAddress = toRawAddress(address);
            
            // Search by multiple variants:
            // 1. Canonical non-bounceable (UQ...)
            // 2. Bounceable variant (EQ...)
            // 3. Raw format (0:hex)
            const searchVariants = [
                { address: canonicalAddress, isActive: true },
                { address: canonicalAddress.replace(/^UQ/, 'EQ'), isActive: true },
            ];
            
            // Add raw address variant if available
            if (rawAddress) {
                searchVariants.push({ rawAddress: rawAddress, isActive: true });
            }
            
            const monitored = await MonitoredAddress.findOne({
                $or: searchVariants
            });
            
            return monitored;
        } catch (error) {
            console.error('[MONITOR] Error checking address:', error.message);
            return null;
        }
    }

    /**
     * Process a single transaction (v3 API format - like old code)
     */
    async processTransaction(tx, blockSeqno) {
        try {
            // Check like old code: skip if has outgoing messages
            if (!tx.in_msg || !tx.in_msg.source || !tx.in_msg.value) {
                return;
            }
            
            // tx.account is in raw format from v3 API
            const rawDestination = tx.account;
            
            const monitoredAddress = await this.isMonitoredAddress(rawDestination);
            if (!monitoredAddress) {
                return;
            }
            
            // Convert to friendly for display and storage
            const friendlyDest = hexToFriendlyAddress(rawDestination);
            const friendlyFrom = tx.in_msg.source ? hexToFriendlyAddress(tx.in_msg.source) : 'external';
            
            const txHash = bocHashToHex(tx.hash);
            const txLt = tx.lt.toString();
            
            const exists = await Transaction.findOne({
                hash: txHash,
                lt: txLt
            });
            
            if (exists) {
                return;
            }
            
            const amount = fromNano(tx.in_msg.value);
            const comment = tx.in_msg.message || '';
            
            console.log(`[MONITOR] Deposit ${amount} TON to ${friendlyDest.slice(0, 10)}...`);
            
            const transaction = new Transaction({
                hash: txHash,
                type: 'deposit',
                fromAddress: friendlyFrom,
                toAddress: friendlyDest,
                amount,
                amountNano: tx.in_msg.value.toString(),
                comment,
                blockSeqno,
                lt: txLt,
                status: 'processing'
            });

            await transaction.save();

            const webhookPayload = {
                transactionHash: txHash,
                type: 'deposit',
                from: friendlyFrom,
                to: friendlyDest,
                amount,
                amountNano: tx.in_msg.value.toString(),
                comment,
                blockSeqno,
                timestamp: new Date().toISOString()
            };

            if (monitoredAddress.webhookUrl) {
                await enqueueWebhook(
                    transaction._id.toString(),
                    monitoredAddress.webhookUrl,
                    webhookPayload
                );
            } else {
                transaction.status = 'completed';
                transaction.webhookDelivered = false;
                transaction.processedAt = new Date();
                await transaction.save();
            }
        } catch (error) {
            console.error('[MONITOR] Error processing transaction:', error.message);
        }
    }

    /**
     * Fetch transactions for a block using v3 API
     */
    async getTransactionsByBlock(blockNumber) {
        try {
            let allTransactions = [];
            let offset = 0;
            const limit = 100;
            let hasMore = true;
            
            while (hasMore) {
                const url = `${config.TON_V3_API_ENDPOINT}transactionsByMasterchainBlock?seqno=${blockNumber}&limit=${limit}&offset=${offset}`;
                
                const response = await fetch(url, {
                    method: 'GET',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'X-API-Key': config.TON_API_KEY
                    }
                });

                // TON Center v3 may lag behind masterchain by a few blocks.
                // In that case it responds with 404 for not-yet-indexed blocks.
                // Also handle 429 (rate limiting) without advancing checkpoints.
                if (!response.ok) {
                    if (response.status === 404 || response.status === 429) {
                        return { transactions: [], notReady: true, status: response.status };
                    }
                    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                }

                const data = await response.json();
                
                if (data.error) {
                    throw new Error(data.error);
                }

                const transactions = data.transactions || [];
                allTransactions = allTransactions.concat(transactions);
                
                if (transactions.length < limit) {
                    hasMore = false;
                } else {
                    offset += limit;
                }
            }

            return { transactions: allTransactions, notReady: false, status: 200 };
        } catch (error) {
            console.error('[MONITOR] Failed to fetch block transactions:', error.message);
            // Unknown failure: do not advance checkpoint.
            return { transactions: [], notReady: true, status: null, error };
        }
    }

    /**
     * Scan historical blocks for missed transactions
     * @param {number} fromBlock - Starting block number
     * @param {number} toBlock - Ending block number (optional, defaults to current)
     */
    async scanHistoricalBlocks(fromBlock, toBlock = null) {
        try {
            if (!toBlock) {
                const masterchainInfo = await this.client.getMasterchainInfo();
                toBlock = masterchainInfo.latestSeqno;
            }

            console.log(`[MONITOR] Scanning historical blocks from ${fromBlock} to ${toBlock}`);
            let lastScannedBlock = fromBlock - 1;

            for (let blockNum = fromBlock; blockNum <= toBlock; blockNum++) {
                console.log(`[MONITOR] Scanning block ${blockNum} (${blockNum - fromBlock + 1}/${toBlock - fromBlock + 1})`);
                
                const { transactions, notReady } = await this.getTransactionsByBlock(blockNum);
                if (notReady) {
                    console.warn(`[MONITOR] Block ${blockNum} is not available yet in TON v3 indexer; stopping historical scan at ${blockNum - 1}`);
                    break;
                }
                
                for (const tx of transactions) {
                    await this.processTransaction(tx, blockNum);
                }

                // Save only the latest checkpoint (singleton)
                await this.saveCheckpoint(blockNum, transactions.length);

                // Small delay to avoid rate limiting
                await new Promise(resolve => setTimeout(resolve, 100));

                lastScannedBlock = blockNum;
            }

            if (lastScannedBlock >= fromBlock) {
                // Never move backwards if monitor is already ahead.
                this.lastProcessedBlock = Math.max(this.lastProcessedBlock, lastScannedBlock);
            }
            console.log(`[MONITOR] Historical scan complete. Last scanned block: ${lastScannedBlock}`);
        } catch (error) {
            console.error('[MONITOR] Error scanning historical blocks:', error.message);
            throw error;
        }
    }

    /**
     * Main monitoring tick
     */
    async tick() {
        if (this.isProcessing) {
            return;
        }

        if (this.cooldownUntil && Date.now() < this.cooldownUntil) {
            return;
        }

        this.isProcessing = true;

        try {
            const masterchainInfo = await this.client.getMasterchainInfo();
            const latestBlock = masterchainInfo.latestSeqno;

            if (latestBlock > this.lastProcessedBlock) {
                const blockToProcess = this.lastProcessedBlock + 1;

                const { transactions, notReady, status } = await this.getTransactionsByBlock(blockToProcess);
                if (notReady) {
                    // TON Center v3 isn't ready for this block yet (or rate-limited).
                    // Wait a bit and retry later WITHOUT advancing lastProcessedBlock.
                    this.cooldownUntil = Date.now() + this.blockNotReadyBackoffMs;
                    if (status === 404) {
                        console.log(`[MONITOR] Block ${blockToProcess} not indexed yet (v3 404). Retrying in ${this.blockNotReadyBackoffMs}ms`);
                    } else if (status === 429) {
                        console.warn(`[MONITOR] Rate limited by TON v3 (429). Retrying in ${this.blockNotReadyBackoffMs}ms`);
                    } else {
                        console.warn(`[MONITOR] Block ${blockToProcess} fetch failed; retrying in ${this.blockNotReadyBackoffMs}ms`);
                    }
                    return;
                }
                
                console.log(`[MONITOR] Block ${blockToProcess}: ${transactions.length} tx`);

                for (const tx of transactions) {
                    await this.processTransaction(tx, blockToProcess);
                }

                // Save only the latest checkpoint (singleton)
                await this.saveCheckpoint(blockToProcess, transactions.length);

                this.lastProcessedBlock = blockToProcess;
                
            }
        } catch (error) {
            console.error('[MONITOR] Error in tick:', error.message);
        } finally {
            this.isProcessing = false;
        }
    }

    /**
     * Start monitoring
     */
    start() {
        const intervalMs = Math.max(config.POLLING_INTERVAL, config.MIN_POLLING_INTERVAL_MS ?? 250);
        console.log(`[MONITOR] Starting transaction monitor (interval: ${intervalMs}ms)`);
        monitorInterval = setInterval(() => this.tick(), intervalMs);
    }

    /**
     * Stop monitoring
     */
    stop() {
        if (monitorInterval) {
            clearInterval(monitorInterval);
            monitorInterval = null;
            console.log('[MONITOR] Transaction monitor stopped');
        }
    }
}

let blockMonitor = null;

/**
 * Initialize and start transaction monitoring
 */
export const startTransactionMonitor = async () => {
    if (isMonitoring) {
        console.log('[MONITOR] Monitor already running');
        return;
    }

    try {
        blockMonitor = new BlockMonitor();
        await blockMonitor.init();
        blockMonitor.start();
        isMonitoring = true;
        console.log('[MONITOR] Transaction monitoring started');
    } catch (error) {
        console.error('[MONITOR] Failed to start monitor:', error.message);
        throw error;
    }
};

/**
 * Stop transaction monitoring
 */
export const stopTransactionMonitor = () => {
    if (blockMonitor) {
        blockMonitor.stop();
        blockMonitor = null;
        isMonitoring = false;
    }
};

/**
 * Check if monitoring is active
 */
export const isMonitoringActive = () => {
    return isMonitoring;
};

/**
 * Scan last N blocks for transactions
 */
export const scanLastBlocks = async (blockCount = 100) => {
    if (!blockMonitor) {
        throw new Error('Monitor not initialized');
    }

    const masterchainInfo = await blockMonitor.client.getMasterchainInfo();
    const latestBlock = masterchainInfo.latestSeqno;
    const fromBlock = Math.max(0, latestBlock - blockCount);

    await blockMonitor.scanHistoricalBlocks(fromBlock, latestBlock);
};

/**
 * Scan specific block range
 */
export const scanBlockRange = async (fromBlock, toBlock) => {
    if (!blockMonitor) {
        throw new Error('Monitor not initialized');
    }

    await blockMonitor.scanHistoricalBlocks(fromBlock, toBlock);
};
