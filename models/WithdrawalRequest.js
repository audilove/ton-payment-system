import mongoose from 'mongoose';

const withdrawalRequestSchema = new mongoose.Schema({
    toAddress: {
        type: String,
        required: true
    },
    amount: {
        type: String,
        required: true
    },
    amountNano: {
        type: String,
        required: true
    },
    feeOnSender: {
        type: Boolean,
        default: false
    },
    comment: {
        type: String,
        default: ''
    },
    status: {
        type: String,
        enum: ['pending', 'processing', 'sent', 'confirmed', 'pending_confirmation', 'failed'],
        default: 'pending',
        index: true
    },
    seqno: {
        type: Number,
        default: null
    },
    transactionHash: {
        type: String,
        default: null,
        index: true
    },
    errorMessage: {
        type: String,
        default: null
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

const WithdrawalRequest = mongoose.model('WithdrawalRequest', withdrawalRequestSchema);

export default WithdrawalRequest;
