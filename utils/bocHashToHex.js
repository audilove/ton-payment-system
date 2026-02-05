export const bocHashToHex = (hash) => {
    // Base64 encoded hash to hex conversion
    const decodedBytes = Buffer.from(hash, 'base64');
    return decodedBytes.toString('hex');
};
