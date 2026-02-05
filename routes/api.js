import express from 'express';
import { getHotWalletBalance, generateWallet } from '../services/walletService.js';
import { createWithdrawal, getWithdrawalStatus } from '../services/withdrawalService.js';
import { scanLastBlocks, scanBlockRange } from '../services/monitorService.js';
import MonitoredAddress from '../models/MonitoredAddress.js';
import { normalizeAddress, toRawAddress } from '../utils/hexToFriendlyAddress.js';

const router = express.Router();

/**
 * Health check endpoint (no auth required)
 */
router.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        uptime: process.uptime()
    });
});

/**
 * Get wallet information and balance
 */
router.get('/wallet/info', async (req, res) => {
    try {
        const walletInfo = await getHotWalletBalance();
        res.json(walletInfo);
    } catch (error) {
        console.error('[API] Error getting wallet info:', error.message);
        res.status(500).json({
            error: 'Internal Server Error',
            message: error.message
        });
    }
});

/**
 * Generate new wallet and start monitoring
 */
router.post('/wallet/generate', async (req, res) => {
    try {
        const { version = 'v4', enableMonitoring = false, webhookUrl } = req.body;
        
        if (!['v4', 'v5'].includes(version)) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Invalid wallet version. Must be v4 or v5'
            });
        }

        const wallet = await generateWallet(version);
        
        // Auto-register monitoring if requested
        if (enableMonitoring) {
            const canonicalAddress = normalizeAddress(wallet.address);
            const rawAddr = toRawAddress(wallet.address);
            
            const monitoredAddress = new MonitoredAddress({
                address: canonicalAddress,
                rawAddress: rawAddr,
                webhookUrl: webhookUrl || null,
                isActive: true
            });
            await monitoredAddress.save();
            console.log(`[API] Auto-registered monitoring for: ${canonicalAddress}`);
        }
        
        res.json(wallet);
    } catch (error) {
        console.error('[API] Error generating wallet:', error.message);
        res.status(500).json({
            error: 'Internal Server Error',
            message: error.message
        });
    }
});

/**
 * Create withdrawal request
 */
router.post('/withdrawal/create', async (req, res) => {
    try {
        const { toAddress, amount, feeOnSender = false, comment = '' } = req.body;

        if (!toAddress || !amount) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Missing required fields: toAddress, amount'
            });
        }

        const result = await createWithdrawal(toAddress, amount, feeOnSender, comment);
        res.json(result);
    } catch (error) {
        console.error('[API] Error creating withdrawal:', error.message);
        
        if (error.message.includes('Invalid') || error.message.includes('Insufficient')) {
            return res.status(400).json({
                error: 'Bad Request',
                message: error.message,
                code: error.message.includes('Insufficient') ? 'INSUFFICIENT_BALANCE' : 'INVALID_REQUEST'
            });
        }

        res.status(500).json({
            error: 'Internal Server Error',
            message: error.message
        });
    }
});

/**
 * Get withdrawal status
 */
router.get('/withdrawal/status/:hashId', async (req, res) => {
    try {
        const { hashId } = req.params;
        const status = await getWithdrawalStatus(hashId);
        res.json(status);
    } catch (error) {
        console.error('[API] Error getting withdrawal status:', error.message);
        
        if (error.message.includes('not found')) {
            return res.status(404).json({
                error: 'Not Found',
                message: 'Withdrawal request not found'
            });
        }

        res.status(500).json({
            error: 'Internal Server Error',
            message: error.message
        });
    }
});

/**
 * Register address for monitoring
 */
router.post('/monitor/address', async (req, res) => {
    try {
        const { address, webhookUrl } = req.body;

        if (!address) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Missing required field: address'
            });
        }

        // Normalize address to canonical format
        const canonicalAddress = normalizeAddress(address);
        if (!canonicalAddress) {
            return res.status(400).json({
                error: 'Bad Request',
                message: 'Invalid address format'
            });
        }
        
        const rawAddr = toRawAddress(address);

        // Check if already exists by canonical address
        let monitoredAddress = await MonitoredAddress.findOne({ address: canonicalAddress });
        
        if (monitoredAddress) {
            // Update existing
            monitoredAddress.webhookUrl = webhookUrl || null;
            monitoredAddress.rawAddress = rawAddr;
            monitoredAddress.isActive = true;
            await monitoredAddress.save();
        } else {
            // Create new
            monitoredAddress = new MonitoredAddress({
                address: canonicalAddress,
                rawAddress: rawAddr,
                webhookUrl: webhookUrl || null,
                isActive: true
            });
            await monitoredAddress.save();
        }

        console.log(`[API] Registered monitoring for address: ${canonicalAddress}`);

        res.json({
            success: true,
            addressId: monitoredAddress._id.toString(),
            address: monitoredAddress.address,
            rawAddress: monitoredAddress.rawAddress
        });
    } catch (error) {
        console.error('[API] Error registering monitored address:', error.message);
        res.status(500).json({
            error: 'Internal Server Error',
            message: error.message
        });
    }
});

/**
 * Remove monitored address
 */
router.delete('/monitor/address/:address', async (req, res) => {
    try {
        const { address } = req.params;

        const result = await MonitoredAddress.findOneAndUpdate(
            { address },
            { isActive: false }
        );

        if (!result) {
            return res.status(404).json({
                error: 'Not Found',
                message: 'Monitored address not found'
            });
        }

        console.log(`[API] Stopped monitoring address: ${address}`);

        res.json({
            success: true,
            message: 'Address monitoring stopped'
        });
    } catch (error) {
        console.error('[API] Error removing monitored address:', error.message);
        res.status(500).json({
            error: 'Internal Server Error',
            message: error.message
        });
    }
});

/**
 * List all monitored addresses
 */
router.get('/monitor/addresses', async (req, res) => {
    try {
        const addresses = await MonitoredAddress.find({ isActive: true })
            .select('address rawAddress webhookUrl isActive createdAt')
            .lean();

        res.json({
            addresses
        });
    } catch (error) {
        console.error('[API] Error listing monitored addresses:', error.message);
        res.status(500).json({
            error: 'Internal Server Error',
            message: error.message
        });
    }
});

/**
 * Scan last N blocks for missed transactions
 */
router.post('/monitor/scan', async (req, res) => {
    try {
        const { blockCount = 100, fromBlock, toBlock } = req.body;

        console.log('[API] Starting historical block scan...');

        if (fromBlock !== undefined && toBlock !== undefined) {
            await scanBlockRange(fromBlock, toBlock);
            res.json({
                success: true,
                message: `Scanned blocks from ${fromBlock} to ${toBlock}`,
                scannedBlocks: toBlock - fromBlock + 1
            });
        } else {
            await scanLastBlocks(blockCount);
            res.json({
                success: true,
                message: `Scanned last ${blockCount} blocks`,
                scannedBlocks: blockCount
            });
        }
    } catch (error) {
        console.error('[API] Error scanning blocks:', error.message);
        res.status(500).json({
            error: 'Internal Server Error',
            message: error.message
        });
    }
});

export default router;
