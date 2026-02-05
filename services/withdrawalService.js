import { Address, beginCell, fromNano, internal, toNano } from '@ton/ton';
import WithdrawalRequest from '../models/WithdrawalRequest.js';
import { getHotWallet, getHotWalletKeyPair, getTonClient } from './walletService.js';
import { sleep } from '../utils/sleep.js';
import { bocHashToHex } from '../utils/bocHashToHex.js';

/**
 * Validate TON address
 */
const validateAddress = (address) => {
    try {
        Address.parse(address);
        return true;
    } catch (error) {
        return false;
    }
};

/**
 * Get hot wallet balance
 */
const getBalanceInfo = async () => {
    try {
        const client = getTonClient();
        const hotWallet = getHotWallet();
        
        const balance = await client.getBalance(hotWallet.address);
        const balanceTon = fromNano(balance);

        return {
            balance: balanceTon,
            balanceNano: balance.toString()
        };
    } catch (error) {
        console.error('[WITHDRAWAL] Error getting balance:', error.message);
        throw error;
    }
};

/**
 * Get hot wallet balance with retry until it changes
 */
const getUpdatedBalance = async (previousBalance, maxAttempts = 5) => {
    for (let i = 0; i < maxAttempts; i++) {
        await sleep(3000); // Wait 3 seconds
        
        const balanceInfo = await getBalanceInfo();
        
        // Check if balance changed
        if (balanceInfo.balanceNano !== previousBalance) {
            console.log(`[WITHDRAWAL] Balance updated after ${i + 1} attempt(s)`);
            return { ...balanceInfo, balanceChanged: true };
        }
        
        console.log(`[WITHDRAWAL] Balance not changed, attempt ${i + 1}/${maxAttempts}`);
    }
    
    // Return current balance with warning
    const balanceInfo = await getBalanceInfo();
    console.log('[WITHDRAWAL] Warning: Balance did not change after transaction');
    return { ...balanceInfo, balanceChanged: false };
};

/**
 * Create a withdrawal request
 */
export const createWithdrawal = async (toAddress, amount, feeOnSender = false, comment = '') => {
    try {
        // Validate address
        if (!validateAddress(toAddress)) {
            throw new Error('Invalid destination address');
        }

        // Validate amount and normalize to avoid floating point precision issues
        const amountNum = parseFloat(amount);
        if (isNaN(amountNum) || amountNum <= 0) {
            throw new Error('Invalid amount');
        }
        
        // Normalize amount to 4 decimal places to avoid floating point precision issues
        const normalizedAmount = Number(amountNum.toFixed(4));
        if (normalizedAmount <= 0) {
            throw new Error('Invalid amount');
        }

        // Convert to nanoTON using normalized amount
        const amountNano = toNano(normalizedAmount.toString());

        // Check balance
        const client = getTonClient();
        const hotWallet = getHotWallet();
        const balanceBeforeTx = await client.getBalance(hotWallet.address);
        const balance = balanceBeforeTx;

        // Calculate required balance
        const estimatedFee = toNano('0.01'); // Estimated network fee
        // When feeOnSender = true: need amount + fee (fee paid separately)
        // When feeOnSender = false: need only amount (fee deducted from amount)
        const requiredBalance = feeOnSender ? amountNano + estimatedFee : amountNano;

        if (balance < requiredBalance) {
            const requiredTon = fromNano(requiredBalance);
            const availableTon = fromNano(balance);
            const feeMsg = feeOnSender ? ` (${amount} + fee)` : '';
            throw new Error(`Insufficient balance. Required: ${requiredTon} TON${feeMsg}, Available: ${availableTon} TON`);
        }

        // Create withdrawal request
        const withdrawalRequest = new WithdrawalRequest({
            toAddress,
            amount: normalizedAmount.toString(),
            amountNano: amountNano.toString(),
            feeOnSender,
            comment: comment || '',
            status: 'pending'
        });

        await withdrawalRequest.save();

        console.log(`[WITHDRAWAL] Created withdrawal request ${withdrawalRequest._id}: ${normalizedAmount} TON to ${toAddress}`);

        // Process withdrawal immediately
        const result = await processWithdrawal(withdrawalRequest._id.toString());

        return result;
    } catch (error) {
        console.error('[WITHDRAWAL] Failed to create withdrawal:', error.message);
        throw error;
    }
};

/**
 * Process a withdrawal request
 */
export const processWithdrawal = async (withdrawalId) => {
    try {
        const withdrawalRequest = await WithdrawalRequest.findById(withdrawalId);
        
        if (!withdrawalRequest) {
            throw new Error('Withdrawal request not found');
        }

        if (withdrawalRequest.status !== 'pending') {
            console.log(`[WITHDRAWAL] Request ${withdrawalId} already processed with status: ${withdrawalRequest.status}`);
            return {
                status: withdrawalRequest.status,
                transactionHash: withdrawalRequest.transactionHash,
                withdrawalId: withdrawalId
            };
        }

        // Update status to processing
        withdrawalRequest.status = 'processing';
        await withdrawalRequest.save();

        const client = getTonClient();
        const hotWallet = getHotWallet();
        const keyPair = getHotWalletKeyPair();

        // Get current seqno
        const seqno = await hotWallet.getSeqno();
        withdrawalRequest.seqno = seqno;
        await withdrawalRequest.save();

        console.log(`[WITHDRAWAL] Processing withdrawal ${withdrawalId} with seqno ${seqno}`);

        // Determine sendMode based on feeOnSender
        // sendMode 3 = pay fees separately (sender pays fee on top of amount)
        // sendMode 1 = default mode (fee deducted from amount)
        const sendMode = withdrawalRequest.feeOnSender ? 3 : 1;

        // Create comment cell if comment exists
        let commentCell = undefined;
        if (withdrawalRequest.comment) {
            commentCell = beginCell()
                .storeUint(0, 32) // text comment opcode
                .storeStringTail(withdrawalRequest.comment)
                .endCell();
        }

        // Create transfer with optional comment
        const transfer = await hotWallet.createTransfer({
            seqno,
            secretKey: keyPair.secretKey,
            sendMode,
            messages: [
                internal({
                    value: BigInt(withdrawalRequest.amountNano),
                    to: withdrawalRequest.toAddress,
                    bounce: false,
                    body: commentCell,
                })
            ]
        });

        // Send transfer
        await hotWallet.send(transfer);
        
        console.log(`[WITHDRAWAL] Transaction sent for withdrawal ${withdrawalId}`);

        withdrawalRequest.status = 'sent';
        await withdrawalRequest.save();

        // Store balance before transaction for comparison
        const balanceBeforeTx = await client.getBalance(hotWallet.address);
        const previousBalanceNano = balanceBeforeTx.toString();

        // Wait for transaction confirmation by searching in hot wallet's history
        const transaction = await waitForTransactionBySender(
            withdrawalRequest.seqno,
            withdrawalRequest.toAddress
        );

        if (transaction) {
            const transactionHash = bocHashToHex(transaction.hash().toString('base64'));
            
            withdrawalRequest.status = 'confirmed';
            withdrawalRequest.transactionHash = transactionHash;
            withdrawalRequest.processedAt = new Date();
            await withdrawalRequest.save();

            console.log(`[WITHDRAWAL] Withdrawal ${withdrawalId} confirmed. Hash: ${transactionHash}`);

            // Get updated balance after transaction with retry
            const balanceInfo = await getUpdatedBalance(previousBalanceNano);

            const response = {
                status: 'success',
                transactionHash,
                withdrawalId: withdrawalId,
                balance: balanceInfo.balance,
                balanceNano: balanceInfo.balanceNano
            };

            // Add warning if balance didn't change
            if (!balanceInfo.balanceChanged) {
                response.warning = 'Balance did not update after transaction';
            }

            return response;
        } else {
            console.log(`[WITHDRAWAL] Transaction confirmation timeout for withdrawal ${withdrawalId}`);
            
            withdrawalRequest.status = 'pending_confirmation';
            withdrawalRequest.transactionHash = null;
            withdrawalRequest.errorMessage = 'Transaction sent, hash retrieval in progress';
            withdrawalRequest.processedAt = new Date();
            await withdrawalRequest.save();

            // Get updated balance even on timeout with retry
            const balanceInfo = await getUpdatedBalance(previousBalanceNano);

            const response = {
                status: 'pending_confirmation',
                transactionHash: null,
                withdrawalId: withdrawalId,
                balance: balanceInfo.balance,
                balanceNano: balanceInfo.balanceNano,
                message: 'Transaction sent, hash retrieval in progress'
            };

            // Add warning if balance didn't change
            if (!balanceInfo.balanceChanged) {
                response.warning = 'Balance did not update after transaction';
            }

            return response;
        }
    } catch (error) {
        console.error(`[WITHDRAWAL] Failed to process withdrawal ${withdrawalId}:`, error.message);

        // Update withdrawal request with error
        try {
            const withdrawalRequest = await WithdrawalRequest.findById(withdrawalId);
            if (withdrawalRequest) {
                withdrawalRequest.status = 'failed';
                withdrawalRequest.errorMessage = error.message;
                withdrawalRequest.processedAt = new Date();
                await withdrawalRequest.save();
            }
        } catch (updateError) {
            console.error('[WITHDRAWAL] Failed to update withdrawal status:', updateError.message);
        }

        throw error;
    }
};

/**
 * Wait for transaction confirmation by searching in hot wallet's outgoing transactions
 */
const waitForTransactionBySender = async (seqno, toAddress) => {
    const client = getTonClient();
    const hotWallet = getHotWallet();
    const maxAttempts = 20; // 20 * 2 seconds = 40 seconds
    const toAddressParsed = Address.parse(toAddress);
    
    for (let i = 0; i < maxAttempts; i++) {
        await sleep(2000);

        try {
            const transactions = await client.getTransactions(
                hotWallet.address,
                { limit: 10 }
            );

            if (transactions.length === 0) continue;

            // Search through transactions for matching outgoing message
            for (const tx of transactions) {
                // Skip if no outgoing messages
                if (!tx.outMessages || tx.outMessages.size === 0) continue;

                // Check each outgoing message
                for (const [, outMsg] of tx.outMessages) {
                    if (outMsg.info.type === 'internal') {
                        const destAddr = outMsg.info.dest;
                        
                        // Compare addresses
                        if (destAddr.equals(toAddressParsed)) {
                            console.log('[WITHDRAWAL] Transaction confirmed on blockchain');
                            return tx;
                        }
                    }
                }
            }
        } catch (error) {
            console.error('[WITHDRAWAL] Error checking transaction:', error.message);
        }
    }

    console.log('[WITHDRAWAL] Transaction confirmation timeout');
    return null;
};

/**
 * Get withdrawal status
 */
export const getWithdrawalStatus = async (withdrawalId) => {
    try {
        const withdrawal = await WithdrawalRequest.findById(withdrawalId);
        
        if (!withdrawal) {
            throw new Error('Withdrawal request not found');
        }

        return {
            status: withdrawal.status,
            amount: withdrawal.amount,
            toAddress: withdrawal.toAddress,
            transactionHash: withdrawal.transactionHash,
            errorMessage: withdrawal.errorMessage,
            createdAt: withdrawal.createdAt,
            processedAt: withdrawal.processedAt
        };
    } catch (error) {
        console.error('[WITHDRAWAL] Failed to get status:', error.message);
        throw error;
    }
};
