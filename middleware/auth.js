import config from '../config/config.js';
import crypto from 'crypto';

/**
 * Middleware to authenticate requests using x-api-key header
 */
export const apiKeyAuth = (req, res, next) => {
    const apiKey = req.header('x-api-key');

    if (!apiKey) {
        return res.status(401).json({
            error: 'Unauthorized',
            message: 'Missing x-api-key header'
        });
    }

    // Constant-time comparison to prevent timing attacks
    const providedKey = Buffer.from(apiKey);
    const validKey = Buffer.from(config.API_KEY);

    if (providedKey.length !== validKey.length || !crypto.timingSafeEqual(providedKey, validKey)) {
        console.log(`[AUTH] Failed authentication attempt from ${req.ip}`);
        return res.status(401).json({
            error: 'Unauthorized',
            message: 'Invalid API key'
        });
    }

    next();
};
