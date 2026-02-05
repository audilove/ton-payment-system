import { TonClient, WalletContractV4, WalletContractV5R1, fromNano } from '@ton/ton';
import { mnemonicToPrivateKey, mnemonicNew } from '@ton/crypto';
import config from '../config/config.js';
import Wallet from '../models/Wallet.js';

let hotWallet = null;
let hotWalletAddress = null;
let hotWalletKeyPair = null;
let tonClient = null;

/**
 * Initialize TON client
 */
const initTonClient = () => {
    if (!tonClient) {
        tonClient = new TonClient({
            endpoint: config.TON_API_ENDPOINT,
            apiKey: config.TON_API_KEY,
        });
    }
    return tonClient;
};

/**
 * Get TON client instance
 */
export const getTonClient = () => {
    if (!tonClient) {
        initTonClient();
    }
    return tonClient;
};

/**
 * Initialize hot wallet from mnemonic on service startup
 */
export const initHotWallet = async () => {
    try {
        if (!config.HOT_WALLET_MNEMONIC) {
            throw new Error('HOT_WALLET_MNEMONIC not configured');
        }

        const mnemonics = config.HOT_WALLET_MNEMONIC.split(' ');
        if (mnemonics.length !== 24) {
            throw new Error('Invalid mnemonic: must be 24 words');
        }

        const client = initTonClient();
        hotWalletKeyPair = await mnemonicToPrivateKey(mnemonics);

        const workchain = 0;
        const wallet = WalletContractV4.create({ 
            workchain, 
            publicKey: hotWalletKeyPair.publicKey 
        });

        hotWallet = client.open(wallet);
        hotWalletAddress = hotWallet.address.toString({ 
            bounceable: false, 
            urlSafe: true 
        });

        console.log('[WALLET] Hot wallet initialized:', hotWalletAddress);

        // Check initial balance
        const balance = await client.getBalance(hotWallet.address);
        console.log('[WALLET] Hot wallet balance:', fromNano(balance), 'TON');

        return {
            address: hotWalletAddress,
            balance: fromNano(balance)
        };
    } catch (error) {
        console.error('[WALLET] Failed to initialize hot wallet:', error.message);
        throw error;
    }
};

/**
 * Get hot wallet instance
 */
export const getHotWallet = () => {
    if (!hotWallet) {
        throw new Error('Hot wallet not initialized');
    }
    return hotWallet;
};

/**
 * Get hot wallet key pair
 */
export const getHotWalletKeyPair = () => {
    if (!hotWalletKeyPair) {
        throw new Error('Hot wallet not initialized');
    }
    return hotWalletKeyPair;
};

/**
 * Get hot wallet address
 */
export const getHotWalletAddress = () => {
    if (!hotWalletAddress) {
        throw new Error('Hot wallet not initialized');
    }
    return hotWalletAddress;
};

/**
 * Get hot wallet balance
 */
export const getHotWalletBalance = async () => {
    try {
        const client = getTonClient();
        const wallet = getHotWallet();
        
        const balance = await client.getBalance(wallet.address);
        const balanceInTon = fromNano(balance);

        return {
            address: hotWalletAddress,
            balance: balanceInTon,
            balanceNano: balance.toString()
        };
    } catch (error) {
        console.error('[WALLET] Failed to get balance:', error.message);
        throw error;
    }
};

/**
 * Generate a new TON wallet
 */
export const generateWallet = async (version = 'v4') => {
    try {
        const client = getTonClient();
        
        // Generate new mnemonic
        const mnemonics = await mnemonicNew(24);
        const mnemonicString = mnemonics.join(' ');
        
        // Derive key pair
        const keyPair = await mnemonicToPrivateKey(mnemonics);
        
        const workchain = 0;
        let wallet;
        
        if (version === 'v5') {
            wallet = WalletContractV5R1.create({ 
                workchain, 
                publicKey: keyPair.publicKey 
            });
        } else {
            wallet = WalletContractV4.create({ 
                workchain, 
                publicKey: keyPair.publicKey 
            });
        }

        const walletContract = client.open(wallet);
        const address = walletContract.address.toString({ 
            bounceable: false, 
            urlSafe: true 
        });
        const rawAddress = `${workchain}:${walletContract.address.hash.toString('hex').toUpperCase()}`;
        
        const publicKey = keyPair.publicKey.toString('hex');

        // Save to database
        const walletRecord = new Wallet({
            address,
            rawAddress,
            mnemonics: mnemonicString,
            publicKey,
            workchain,
            version
        });

        await walletRecord.save();

        console.log('[WALLET] Generated new wallet:', address);

        return {
            walletId: walletRecord._id.toString(),
            address,
            rawAddress,
            publicKey,
            mnemonics: mnemonicString, // Return unencrypted to user
            version
        };
    } catch (error) {
        console.error('[WALLET] Failed to generate wallet:', error.message);
        throw error;
    }
};

/**
 * Get wallet from database by address
 */
export const getWalletByAddress = async (address) => {
    try {
        const wallet = await Wallet.findOne({ address });
        if (!wallet) {
            return null;
        }

        return wallet.toObject();
    } catch (error) {
        console.error('[WALLET] Failed to get wallet:', error.message);
        throw error;
    }
};
