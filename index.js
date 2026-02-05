import express from 'express';
import mongoose from 'mongoose';
import config from './config/config.js';
import { apiKeyAuth } from './middleware/auth.js';
import apiRoutes from './routes/api.js';
import { initHotWallet } from './services/walletService.js';
import { initWebhookQueue, closeWebhookQueue, getQueueHealth } from './services/webhookQueue.js';
import { startTransactionMonitor, stopTransactionMonitor, isMonitoringActive } from './services/monitorService.js';
import MonitoredAddress from './models/MonitoredAddress.js';
import BlockCheckpoint from './models/BlockCheckpoint.js';

const app = express();

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health check route (no authentication)
app.get('/health', async (req, res) => {
    try {
        const components = {};
        let status = 'ok';
        
        // MongoDB health
        try {
            components.mongodb = mongoose.connection.readyState === 1;
            if (!components.mongodb) status = 'degraded';
        } catch (error) {
            components.mongodb = false;
            status = 'error';
        }
        
        // Redis/Queue health
        try {
            const queueHealth = await getQueueHealth();
            components.redis = queueHealth.isHealthy;
            if (!components.redis) status = 'degraded';
        } catch (error) {
            components.redis = false;
            status = 'degraded';
        }
        
        // Monitor status
        components.monitor = isMonitoringActive();
        if (!components.monitor) status = 'degraded';
        
        // Get last processed block
        let lastBlockProcessed = 0;
        try {
            const lastBlock = await BlockCheckpoint.findOne({ key: 'masterchain' }).lean();
            if (lastBlock) {
                lastBlockProcessed = lastBlock.seqno;
            }
        } catch (error) {
            // Ignore
        }
        
        // Count monitored addresses
        let monitoredAddressesCount = 0;
        try {
            monitoredAddressesCount = await MonitoredAddress.countDocuments({ isActive: true });
        } catch (error) {
            // Ignore
        }
        
        res.json({
            status,
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
            components,
            lastBlockProcessed,
            monitoredAddressesCount
        });
    } catch (error) {
        res.status(503).json({
            status: 'error',
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
            error: 'Health check failed'
        });
    }
});

// Apply authentication to all other routes
app.use(apiKeyAuth);

// API routes
app.use('/', apiRoutes);

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('[ERROR]', err.stack);
    res.status(500).json({
        error: 'Internal Server Error',
        message: config.NODE_ENV === 'development' ? err.message : 'An error occurred'
    });
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        error: 'Not Found',
        message: 'The requested endpoint does not exist'
    });
});

/**
 * Initialize application
 */
const init = async () => {
    try {
        console.log('========================================');
        console.log('Payment Processor Starting...');
        console.log('========================================');

        // 1. Connect to MongoDB
        console.log('[INIT] Connecting to MongoDB...');
        await mongoose.connect(config.MONGODB_URI);
        console.log('[INIT] MongoDB connected successfully');

        // 2. Initialize hot wallet
        console.log('[INIT] Initializing hot wallet...');
        await initHotWallet();
        console.log('[INIT] Hot wallet initialized successfully');

        // 3. Initialize webhook queue
        console.log('[INIT] Initializing webhook queue...');
        initWebhookQueue();
        console.log('[INIT] Webhook queue initialized successfully');

        // 4. Start Express server
        const server = app.listen(config.PORT, () => {
            console.log(`[INIT] Express server listening on port ${config.PORT}`);
        });

        // 5. Start transaction monitor
        console.log('[INIT] Starting transaction monitor...');
        await startTransactionMonitor();
        console.log('[INIT] Transaction monitor started successfully');
        
        // 6. Display monitored addresses
        const monitoredAddresses = await MonitoredAddress.find({ isActive: true }).lean();
        if (monitoredAddresses.length > 0) {
            console.log(`[INIT] Monitoring ${monitoredAddresses.length} addresses:`);
            monitoredAddresses.forEach(addr => {
                console.log(`  - ${addr.address} (raw: ${addr.rawAddress || 'N/A'})`);
            });
        } else {
            console.log('[INIT] No addresses registered for monitoring');
        }

        console.log('========================================');
        console.log('Payment Processor Ready!');
        console.log(`Environment: ${config.NODE_ENV}`);
        console.log(`API Port: ${config.PORT}`);
        console.log(`Polling Interval: ${config.POLLING_INTERVAL}ms`);
        console.log('========================================');

        // Graceful shutdown
        const gracefulShutdown = async (signal) => {
            console.log(`\n[SHUTDOWN] Received ${signal}, shutting down gracefully...`);

            // Stop accepting new connections
            server.close(() => {
                console.log('[SHUTDOWN] HTTP server closed');
            });

            // Stop transaction monitor
            stopTransactionMonitor();

            // Close webhook queue
            await closeWebhookQueue();

            // Close database connection
            await mongoose.connection.close();
            console.log('[SHUTDOWN] Database connection closed');

            console.log('[SHUTDOWN] Shutdown complete');
            process.exit(0);
        };

        // Handle shutdown signals
        process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
        process.on('SIGINT', () => gracefulShutdown('SIGINT'));

        // Handle uncaught errors
        process.on('uncaughtException', (error) => {
            console.error('[FATAL] Uncaught Exception:', error);
            gracefulShutdown('uncaughtException');
        });

        process.on('unhandledRejection', (reason, promise) => {
            console.error('[FATAL] Unhandled Rejection at:', promise, 'reason:', reason);
            gracefulShutdown('unhandledRejection');
        });

    } catch (error) {
        console.error('[INIT] Failed to initialize application:', error);
        process.exit(1);
    }
};

// Start application
init();

export default app;
