import mongoose from 'mongoose';

const transactionSchema = new mongoose.Schema({
    hash: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    type: {
        type: String,
        enum: ['deposit', 'withdrawal'],
        required: true
    },
    fromAddress: {
        type: String,
        required: true
    },
    toAddress: {
        type: String,
        required: true,
        index: true
    },
    amount: {
        type: String,
        required: true
    },
    amountNano: {
        type: String,
        required: true
    },
    comment: {
        type: String,
        default: ''
    },
    blockSeqno: {
        type: Number,
        required: true,
        index: true
    },
    lt: {
        type: String,
        required: true
    },
    status: {
        type: String,
        enum: ['pending', 'processing', 'completed', 'failed'],
        default: 'pending'
    },
    webhookDelivered: {
        type: Boolean,
        default: false
    },
    webhookAttempts: {
        type: Number,
        default: 0
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    processedAt: {
        type: Date,
        default: null
    }
});

// Compound index for efficient queries
transactionSchema.index({ blockSeqno: 1, toAddress: 1 });
transactionSchema.index({ hash: 1, lt: 1 });

const Transaction = mongoose.model('Transaction', transactionSchema);

export default Transaction;
