import Bull from 'bull';
import config from '../config/config.js';
import Transaction from '../models/Transaction.js';

let webhookQueue = null;

/**
 * Initialize webhook queue
 */
export const initWebhookQueue = () => {
    webhookQueue = new Bull('webhook-delivery', {
        redis: {
            host: config.REDIS_HOST,
            port: config.REDIS_PORT
        }
    });

    // Process webhook delivery jobs
    webhookQueue.process(async (job) => {
        const { transactionId, webhookUrl, payload } = job.data;

        console.log(`[WEBHOOK] Processing job for transaction ${transactionId}, attempt ${job.attemptsMade + 1}`);

        try {
            const response = await fetch(webhookUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': config.API_KEY
                },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(config.WEBHOOK_TIMEOUT)
            });

            if (response.status === 200) {
                console.log(`[WEBHOOK] Successfully delivered webhook for transaction ${transactionId}`);

                // Update transaction in database
                await Transaction.findByIdAndUpdate(transactionId, {
                    webhookDelivered: true,
                    webhookAttempts: job.attemptsMade + 1,
                    status: 'completed',
                    processedAt: new Date()
                });

                return { success: true };
            } else {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }
        } catch (error) {
            console.error(`[WEBHOOK] Failed to deliver webhook for transaction ${transactionId}:`, error.message);

            // Update attempt count
            await Transaction.findByIdAndUpdate(transactionId, {
                webhookAttempts: job.attemptsMade + 1
            });

            throw error; // Re-throw to trigger retry
        }
    });

    // Handle failed jobs
    webhookQueue.on('failed', async (job, error) => {
        const { transactionId } = job.data;
        console.error(`[WEBHOOK] Job failed for transaction ${transactionId} after ${job.attemptsMade} attempts:`, error.message);

        // Mark as failed in database after all retries exhausted
        if (job.attemptsMade >= config.WEBHOOK_RETRY_ATTEMPTS) {
            await Transaction.findByIdAndUpdate(transactionId, {
                status: 'completed', // Mark as completed even if webhook failed
                webhookDelivered: false,
                processedAt: new Date()
            });

            console.log(`[WEBHOOK] Transaction ${transactionId} marked as completed with webhook delivery failure`);
        }
    });

    // Handle completed jobs
    webhookQueue.on('completed', (job) => {
        console.log(`[WEBHOOK] Job completed for transaction ${job.data.transactionId}`);
    });

    console.log('[WEBHOOK] Webhook queue initialized');
    return webhookQueue;
};

/**
 * Add webhook delivery job to queue
 */
export const enqueueWebhook = async (transactionId, webhookUrl, payload) => {
    if (!webhookQueue) {
        throw new Error('Webhook queue not initialized');
    }

    const job = await webhookQueue.add(
        {
            transactionId,
            webhookUrl,
            payload
        },
        {
            attempts: config.WEBHOOK_RETRY_ATTEMPTS,
            backoff: {
                type: 'exponential',
                delay: config.WEBHOOK_RETRY_DELAY
            },
            removeOnComplete: true,
            removeOnFail: false
        }
    );

    console.log(`[WEBHOOK] Enqueued webhook delivery job ${job.id} for transaction ${transactionId}`);
    return job;
};

/**
 * Get webhook queue instance
 */
export const getWebhookQueue = () => {
    if (!webhookQueue) {
        throw new Error('Webhook queue not initialized');
    }
    return webhookQueue;
};

/**
 * Get queue health status
 */
export const getQueueHealth = async () => {
    if (!webhookQueue) {
        return { isHealthy: false, reason: 'Queue not initialized' };
    }

    try {
        const client = await webhookQueue.client;
        await client.ping();
        return { isHealthy: true };
    } catch (error) {
        return { isHealthy: false, reason: error.message };
    }
};

/**
 * Close webhook queue gracefully
 */
export const closeWebhookQueue = async () => {
    if (webhookQueue) {
        await webhookQueue.close();
        console.log('[WEBHOOK] Webhook queue closed');
    }
};
