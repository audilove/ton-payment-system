import crypto from 'crypto';
import config from '../config/config.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const SALT_LENGTH = 64;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;

/**
 * Derives a key from the encryption key using PBKDF2
 */
const deriveKey = (salt) => {
    return crypto.pbkdf2Sync(
        config.ENCRYPTION_KEY,
        salt,
        100000,
        KEY_LENGTH,
        'sha512'
    );
};

/**
 * Encrypts a string using AES-256-GCM
 * @param {string} text - The text to encrypt
 * @returns {string} - The encrypted text in format: salt:iv:encrypted:tag (all hex encoded)
 */
export const encrypt = (text) => {
    if (!config.ENCRYPTION_KEY) {
        throw new Error('ENCRYPTION_KEY not configured');
    }

    const salt = crypto.randomBytes(SALT_LENGTH);
    const key = deriveKey(salt);
    const iv = crypto.randomBytes(IV_LENGTH);
    
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    
    const tag = cipher.getAuthTag();
    
    // Return as: salt:iv:encrypted:tag
    return [
        salt.toString('hex'),
        iv.toString('hex'),
        encrypted,
        tag.toString('hex')
    ].join(':');
};

/**
 * Decrypts a string encrypted with encrypt()
 * @param {string} encryptedData - The encrypted data in format: salt:iv:encrypted:tag
 * @returns {string} - The decrypted text
 */
export const decrypt = (encryptedData) => {
    if (!config.ENCRYPTION_KEY) {
        throw new Error('ENCRYPTION_KEY not configured');
    }

    const parts = encryptedData.split(':');
    if (parts.length !== 4) {
        throw new Error('Invalid encrypted data format');
    }

    const salt = Buffer.from(parts[0], 'hex');
    const iv = Buffer.from(parts[1], 'hex');
    const encrypted = parts[2];
    const tag = Buffer.from(parts[3], 'hex');
    
    const key = deriveKey(salt);
    
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    
    return decrypted;
};
