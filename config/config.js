import dotenv from 'dotenv';

dotenv.config();

const config = {
    // Server Configuration
    PORT: process.env.PORT || 3000,
    NODE_ENV: process.env.NODE_ENV || 'development',

    // Database Configuration
    MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/payment-processor',

    // TON Blockchain Configuration
    TON_API_ENDPOINT: process.env.TON_API_ENDPOINT || 'https://toncenter.com/api/v2/jsonRPC',
    TON_INDEX_API: process.env.TON_INDEX_API || 'https://toncenter.com/api/index/',
    TON_V3_API_ENDPOINT: process.env.TON_V3_API_ENDPOINT || 'https://toncenter.com/api/v3/',
    TON_API_KEY: process.env.TON_API_KEY || '',

    // Hot Wallet Configuration
    HOT_WALLET_MNEMONIC: process.env.HOT_WALLET_MNEMONIC || '',

    // Transaction Monitor Configuration
    POLLING_INTERVAL: parseInt(process.env.POLLING_INTERVAL || '5') * 1000, // Convert to milliseconds
    // Prevent runaway tight loops (e.g. POLLING_INTERVAL=0)
    MIN_POLLING_INTERVAL_MS: parseInt(process.env.MIN_POLLING_INTERVAL_MS || '250'),
    // Backoff when TON v3 indexer is behind masterchain (404) or rate-limits (429)
    BLOCK_NOT_READY_BACKOFF_MS: parseInt(process.env.BLOCK_NOT_READY_BACKOFF_MS || '1500'),

    // Webhook Configuration
    WEBHOOK_RETRY_ATTEMPTS: parseInt(process.env.WEBHOOK_RETRY_ATTEMPTS || '5'),
    WEBHOOK_RETRY_DELAY: parseInt(process.env.WEBHOOK_RETRY_DELAY || '5000'),
    WEBHOOK_TIMEOUT: parseInt(process.env.WEBHOOK_TIMEOUT || '10000'),

    // Security Configuration
    API_KEY: process.env.API_KEY || '',

    // Redis Configuration for Bull Queue
    REDIS_URI: process.env.REDIS_URI || 'redis://localhost:6379',
    REDIS_HOST: process.env.REDIS_HOST || 'localhost',
    REDIS_PORT: parseInt(process.env.REDIS_PORT || '6379'),
};

// Validate required configuration
const validateConfig = () => {
    const requiredFields = [
        'MONGODB_URI',
        'TON_API_KEY',
        'HOT_WALLET_MNEMONIC',
        'API_KEY'
    ];

    const missing = requiredFields.filter(field => !config[field]);

    if (missing.length > 0 && config.NODE_ENV === 'production') {
        console.error('Missing required configuration:', missing.join(', '));
        throw new Error('Missing required configuration');
    }

    // Validate API_KEY length (minimum 32 characters for production)
    if (config.NODE_ENV === 'production' && config.API_KEY && config.API_KEY.length < 32) {
        throw new Error('API_KEY must be at least 32 characters in production');
    }

    // Validate mnemonic format (must be 24 words)
    if (config.HOT_WALLET_MNEMONIC) {
        const words = config.HOT_WALLET_MNEMONIC.trim().split(/\s+/);
        if (words.length !== 24) {
            throw new Error('HOT_WALLET_MNEMONIC must contain exactly 24 words');
        }
    }

    // Validate TON_API_KEY is not empty
    if (config.NODE_ENV === 'production' && !config.TON_API_KEY) {
        throw new Error('TON_API_KEY is required in production');
    }
};

// Only validate in production
if (config.NODE_ENV === 'production') {
    validateConfig();
}

export default config;
