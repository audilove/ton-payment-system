import mongoose from 'mongoose';

const walletSchema = new mongoose.Schema({
    address: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    rawAddress: {
        type: String,
        required: true,
        index: true
    },
    mnemonics: {
        type: String,
        required: true // Will be encrypted
    },
    publicKey: {
        type: String,
        required: true
    },
    workchain: {
        type: Number,
        default: 0
    },
    version: {
        type: String,
        enum: ['v4', 'v5'],
        default: 'v4'
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

const Wallet = mongoose.model('Wallet', walletSchema);

export default Wallet;
