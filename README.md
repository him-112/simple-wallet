# Simple Wallet API

Express and PostgreSQL wallet API. All amounts are integer paise.

## Run the app

Requirements: Node.js 22+ and PostgreSQL 14+.

```bash
createdb wallet_api
npm install
cp .env.example .env
```

Set `.env`:

```text
DATABASE_URL=postgresql://postgres:password@localhost:5432/wallet_api
PORT=3000
```

Apply the schema and run the API:

```bash
npm run db:migrate
npm run dev
```

The API runs at `http://localhost:3000`. If port 3000 is in use, change `PORT` before starting. Check code with `npm test` and `npm run typecheck`.

## Structure

```text
src/
├── api/                    # Express routes and server startup
│   ├── app.ts
│   └── server.ts
├── database/               # Database types and migration runner
│   ├── migrate.ts
│   └── types.ts
└── modules/
    ├── auth/auth.service.ts      # Customer bearer keys
    └── wallet/wallet.service.ts  # Accounts and transfers
migrations/                 # Ordered PostgreSQL schema changes
test/                       # Automated tests
```

## Authentication

`POST /customers` creates a customer and returns a one-time-visible `authKey`. All other routes require:

```text
Authorization: Bearer <authKey>
```

Keys expire after one calendar month. `POST /auth/refresh` must be called before expiry; it returns a new key and invalidates the old one. Only SHA-256 key hashes are stored.

## cURL examples

```bash
export API_URL="http://localhost:3000"
```

Create customer one. Copy `authKey` from the response.

```bash
curl -i -X POST "$API_URL/customers" \
  -H "Content-Type: application/json" \
  -d '{"customerId":"customer-1"}'
export CUSTOMER_1_KEY="PASTE_CUSTOMER_1_AUTH_KEY"
```

Create their zero-balance account. Copy its `id`.

```bash
curl -i -X POST "$API_URL/accounts" \
  -H "Authorization: Bearer $CUSTOMER_1_KEY"
export CUSTOMER_1_ACCOUNT="PASTE_CUSTOMER_1_ACCOUNT_ID"
```

Deposit 5,000 paise and read the balance.

```bash
curl -i -X POST "$API_URL/accounts/$CUSTOMER_1_ACCOUNT/deposits" \
  -H "Authorization: Bearer $CUSTOMER_1_KEY" \
  -H "Content-Type: application/json" \
  -d '{"amountPaise":5000}'

curl -i "$API_URL/accounts/$CUSTOMER_1_ACCOUNT/balance" \
  -H "Authorization: Bearer $CUSTOMER_1_KEY"
```

Create customer two and their destination account.

```bash
curl -i -X POST "$API_URL/customers" \
  -H "Content-Type: application/json" \
  -d '{"customerId":"customer-2"}'
export CUSTOMER_2_KEY="PASTE_CUSTOMER_2_AUTH_KEY"

curl -i -X POST "$API_URL/accounts" \
  -H "Authorization: Bearer $CUSTOMER_2_KEY"
export CUSTOMER_2_ACCOUNT="PASTE_CUSTOMER_2_ACCOUNT_ID"
```

Transfer 1,250 paise from customer one to customer two. The authenticated customer must own the source account.

```bash
curl -i -X POST "$API_URL/transfers" \
  -H "Authorization: Bearer $CUSTOMER_1_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"fromAccountId\":\"$CUSTOMER_1_ACCOUNT\",\"toAccountId\":\"$CUSTOMER_2_ACCOUNT\",\"amountPaise\":1250}"
```

Test a refused transfer; it returns `422` without changing balances.

```bash
curl -i -X POST "$API_URL/transfers" \
  -H "Authorization: Bearer $CUSTOMER_1_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"fromAccountId\":\"$CUSTOMER_1_ACCOUNT\",\"toAccountId\":\"$CUSTOMER_2_ACCOUNT\",\"amountPaise\":999999}"
```

Refresh customer one's key, then replace `CUSTOMER_1_KEY` with the returned `authKey`.

```bash
curl -i -X POST "$API_URL/auth/refresh" \
  -H "Authorization: Bearer $CUSTOMER_1_KEY"
```

## Responses

| Status | Meaning |
| --- | --- |
| `200` | Balance, deposit, or key refresh succeeded |
| `201` | Customer, account, or transfer created |
| `400` | Invalid request data or paise amount |
| `401` | Missing, invalid, expired, or rotated key |
| `404` | Account is unavailable to the authenticated customer |
| `409` | Customer ID already exists |
| `422` | Insufficient transfer funds |

## Not included yet

This is a small wallet service and intentionally does not yet include several features expected in a production payment system:

- Idempotency keys for safely retrying deposits and transfers
- Client retry policies, timeouts, and circuit breakers for dependent services
- A message broker and outbox pattern for reliable asynchronous events
- A transaction ledger, audit trail, and reconciliation process
- Rate limiting, monitoring, structured logs, metrics, and alerting
- Customer identity verification, roles, permissions, and key revocation
- Backup, disaster recovery, and horizontal scaling strategy
