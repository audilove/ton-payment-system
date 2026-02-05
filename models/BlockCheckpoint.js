import mongoose from 'mongoose';

const blockCheckpointSchema = new mongoose.Schema({
    key: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    seqno: {
        type: Number,
        required: true,
        index: true
    },
    transactionCount: {
        type: Number,
        default: 0
    },
    checkedAt: {
        type: Date,
        default: Date.now
    }
});

const BlockCheckpoint = mongoose.model('BlockCheckpoint', blockCheckpointSchema);

export default BlockCheckpoint;
