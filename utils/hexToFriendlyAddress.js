import { Address } from '@ton/ton';

/**
 * Convert hex/raw address to friendly non-bounceable address (UQ format)
 * This is the canonical format for internal storage and monitoring
 * @param {string} hexAddress - Raw address in format '0:hex' or '-1:hex'
 * @returns {string} Non-bounceable friendly address (UQ...)
 */
export const hexToFriendlyAddress = (hexAddress) => {
    const friendlyAddress = Address.parse(String(hexAddress)).toString({ 
        bounceable: false, 
        urlSafe: true 
    });
    
    return friendlyAddress;
};

/**
 * Normalize any address format to canonical non-bounceable format
 * Accepts: raw (0:hex), bounceable (EQ...), non-bounceable (UQ...)
 * @param {string} address - Address in any format
 * @returns {string} Non-bounceable friendly address (UQ...)
 */
export const normalizeAddress = (address) => {
    if (!address) return null;
    
    try {
        const parsed = Address.parse(String(address));
        return parsed.toString({ 
            bounceable: false, 
            urlSafe: true 
        });
    } catch (error) {
        console.error('[UTILS] Failed to normalize address:', error.message);
        return null;
    }
};

/**
 * Convert address to raw format (0:hex)
 * @param {string} address - Address in any format
 * @returns {string} Raw address in format '0:hex'
 */
export const toRawAddress = (address) => {
    if (!address) return null;
    
    try {
        const parsed = Address.parse(String(address));
        return `${parsed.workChain}:${parsed.hash.toString('hex').toUpperCase()}`;
    } catch (error) {
        console.error('[UTILS] Failed to convert to raw address:', error.message);
        return null;
    }
};
