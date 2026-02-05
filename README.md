# Payment Processor

Monolithic TON blockchain payment processing service with transaction monitoring, webhook delivery, and withdrawal management.

## Features

- **Transaction Monitoring**: Continuously monitors TON blockchain for incoming transactions to registered addresses
- **Webhook Delivery**: Reliable webhook notifications with automatic retry mechanism
- **Withdrawal Management**: Process outgoing transactions with confirmation tracking
- **Wallet Management**: Generate new wallets and manage hot wallet
- **REST API**: Complete HTTP API with authentication

## Architecture

- **Express.js** - HTTP server
- **MongoDB** - Database for transactions, wallets, and monitoring configuration
- **Redis + Bull** - Queue system for webhook delivery with retry logic
- **TON SDK** - Blockchain interaction (@ton/ton, tonweb)

## Prerequisites

- Node.js >= 18.0.0
- MongoDB >= 5.0
- Redis >= 6.0
- TON API Key from [toncenter.com](https://toncenter.com)

## Installation

1. Clone the repository and navigate to the payment-processor directory

```bash
cd payment-processor
```

2. Install dependencies

```bash
npm install
```

3. Configure environment variables

```bash
cp .env.example .env
```

Edit `.env` and configure:

- `HOT_WALLET_MNEMONIC` - 24-word mnemonic for hot wallet
- `TON_API_KEY` - Your TonCenter API key
- `API_KEY` - Secure API key for authentication
- `ENCRYPTION_KEY` - 32+ character encryption key for wallet storage
- `MONGODB_URI` - MongoDB connection string
- `REDIS_HOST` and `REDIS_PORT` - Redis connection details

## Configuration

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| PORT | Express server port | 3000 |
| MONGODB_URI | MongoDB connection string | mongodb://localhost:27017/payment-processor |
| TON_API_ENDPOINT | TON API endpoint | https://toncenter.com/api/v2/jsonRPC |
| TON_V3_API_ENDPOINT | TON V3 API endpoint | https://toncenter.com/api/v3/ |
| TON_API_KEY | TonCenter API key | Required |
| HOT_WALLET_MNEMONIC | 24-word mnemonic | Required |
| POLLING_INTERVAL | Blockchain polling interval (seconds) | 5 |
| WEBHOOK_RETRY_ATTEMPTS | Max webhook delivery attempts | 5 |
| API_KEY | Master API key | Required |
| ENCRYPTION_KEY | Wallet encryption key | Required |
| REDIS_HOST | Redis host | localhost |
| REDIS_PORT | Redis port | 6379 |

## Running the Service

### Development

```bash
npm run dev
```

### Production

```bash
npm start
```

The service will:
1. Connect to MongoDB
2. Initialize hot wallet
3. Start webhook queue worker
4. Start Express API server
5. Begin blockchain monitoring

## API Endpoints

All endpoints (except `/health`) require `x-api-key` header with configured API key.

### Health Check

```http
GET /health
```

Returns service status (no authentication required).

### Wallet Information

```http
GET /wallet/info
x-api-key: your_api_key
```

Returns hot wallet address and balance.

### Generate Wallet

```http
POST /wallet/generate
x-api-key: your_api_key
Content-Type: application/json

{
  "version": "v4"
}
```

Generates new TON wallet (v4 or v5).

### Create Withdrawal

```http
POST /withdrawal/create
x-api-key: your_api_key
Content-Type: application/json

{
  "toAddress": "UQ...",
  "amount": "1.5",
  "feeOnSender": false,
  "comment": "Payment"
}
```

Creates withdrawal from hot wallet.

### Check Withdrawal Status

```http
GET /withdrawal/status/:hashId
x-api-key: your_api_key
```

Gets withdrawal status by database ID.

### Register Monitored Address

```http
POST /monitor/address
x-api-key: your_api_key
Content-Type: application/json

{
  "address": "UQ...",
  "webhookUrl": "https://your-server.com/webhook"
}
```

Registers address for transaction monitoring.

### Remove Monitored Address

```http
DELETE /monitor/address/:address
x-api-key: your_api_key
```

Stops monitoring specified address.

### List Monitored Addresses

```http
GET /monitor/addresses
x-api-key: your_api_key
```

Returns all monitored addresses.

### Scan Historical Blocks

```http
POST /monitor/scan
x-api-key: your_api_key
Content-Type: application/json

{
  "blockCount": 100
}
```

Scans last N blocks for missed transactions. Alternatively, specify exact block range:

```json
{
  "fromBlock": 45000000,
  "toBlock": 45000100
}
```

## Webhook Payload

When a transaction is detected, the following payload is sent to configured webhook URL:

```json
{
  "transactionHash": "abc123...",
  "type": "deposit",
  "from": "UQ...",
  "to": "UQ...",
  "amount": "1.5",
  "amountNano": "1500000000",
  "comment": "",
  "blockSeqno": 12345678,
  "timestamp": "2024-01-01T00:00:00.000Z"
}
```

The webhook endpoint must return HTTP 200 for successful delivery. Failed deliveries are retried up to 5 times with exponential backoff.

## Database Collections

- **monitoredaddresses** - Addresses being monitored
- **transactions** - All detected transactions
- **wallets** - Generated wallets
- **withdrawalrequests** - Withdrawal operations
- **blockcheckpoints** - Blockchain synchronization state

## Security

- All API endpoints protected by `x-api-key` authentication
- Wallet mnemonics encrypted in database using AES-256-GCM
- Constant-time API key comparison prevents timing attacks
- Transaction verification with direct node queries

## Logging

All events are logged to console with structured format:

- `[INIT]` - Startup events
- `[MONITOR]` - Transaction monitoring
- `[WEBHOOK]` - Webhook delivery
- `[WITHDRAWAL]` - Withdrawal processing
- `[WALLET]` - Wallet operations
- `[AUTH]` - Authentication events
- `[ERROR]` - Error events
- `[SHUTDOWN]` - Shutdown events

## Graceful Shutdown

The service handles `SIGTERM` and `SIGINT` signals for graceful shutdown:

1. Stops accepting new HTTP requests
2. Stops transaction monitor
3. Completes pending webhook deliveries
4. Closes database connections
5. Exits process

## Error Handling

- Network errors: Logged and retried on next cycle
- Database errors: Logged and continued (prevents service halt)
- Invalid transactions: Logged and skipped
- Webhook failures: Retried with exponential backoff

## Development

### Project Structure

```
payment-processor/
├── config/           # Configuration management
├── middleware/       # Express middleware
├── models/           # MongoDB schemas
├── routes/           # API route handlers
├── services/         # Business logic services
├── utils/            # Helper utilities
├── index.js          # Application entry point
├── package.json      # Dependencies and scripts
└── .env.example      # Environment variables template
```

### Adding New Features

1. Create service in `services/`
2. Add routes in `routes/`
3. Update models if needed in `models/`
4. Add configuration in `config/config.js`

## Troubleshooting

### Service won't start

- Check MongoDB is running and accessible
- Check Redis is running and accessible
- Verify all required environment variables are set
- Check hot wallet mnemonic is valid (24 words)

### Transactions not detected

- Verify TON_API_KEY is valid
- Check monitored addresses are registered
- Check blockchain polling interval
- Review monitor logs for errors

### Webhooks not delivered

- Verify webhook URL is accessible
- Check Redis is running
- Review webhook queue logs
- Ensure target server returns HTTP 200

### Withdrawals failing

- Check hot wallet has sufficient balance
- Verify destination address is valid
- Check network connectivity to TON API
- Review withdrawal logs for specific errors

## License

MIT
