import mongoose from 'mongoose';

const monitoredAddressSchema = new mongoose.Schema({
    address: {
        type: String,
        required: true
    },
    rawAddress: {
        type: String,
        sparse: true
    },
    webhookUrl: {
        type: String,
        default: null
    },
    isActive: {
        type: Boolean,
        default: true
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

// Compound indexes for efficient queries
monitoredAddressSchema.index({ address: 1, isActive: 1 });
monitoredAddressSchema.index({ rawAddress: 1, isActive: 1 }, { sparse: true });

// Ensure address is unique
monitoredAddressSchema.index({ address: 1 }, { unique: true });

const MonitoredAddress = mongoose.model('MonitoredAddress', monitoredAddressSchema);

export default MonitoredAddress;
