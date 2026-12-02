import assert from "node:assert/strict";
import test from "node:test";
import { newDb } from "pg-mem";
import { WalletError, WalletService } from "../src/modules/wallet/wallet.service.js";

/** Creates an isolated in-memory wallet with two empty accounts for a test. */
async function walletWithAccounts() {
  const memory = newDb();
  memory.public.none(`
    CREATE TABLE accounts (
      id UUID PRIMARY KEY,
      customer_id TEXT NOT NULL,
      balance_paise INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  const { Pool } = memory.adapters.createPg();
  const pool = new Pool();
  const wallet = new WalletService(pool);
  const source = await wallet.createAccount("customer-a");
  const destination = await wallet.createAccount("customer-b");
  return { pool, wallet, source, destination };
}

test("transfers paise from one account to another", async () => {
  const { pool, wallet, source, destination } = await walletWithAccounts();
  try {
    await wallet.deposit("customer-a", source.id, 500);
    await wallet.transfer("customer-a", source.id, destination.id, 175);

    assert.equal((await wallet.getAccount("customer-a", source.id)).balancePaise, 325);
    assert.equal((await wallet.getAccount("customer-b", destination.id)).balancePaise, 175);
  } finally {
    await pool.end();
  }
});

test("refuses a transfer that would overdraw the source account", async () => {
  const { pool, wallet, source, destination } = await walletWithAccounts();
  try {
    await wallet.deposit("customer-a", source.id, 100);
    await assert.rejects(
      wallet.transfer("customer-a", source.id, destination.id, 101),
      (error: unknown) => error instanceof WalletError && error.code === "INSUFFICIENT_FUNDS",
    );

    assert.equal((await wallet.getAccount("customer-a", source.id)).balancePaise, 100);
    assert.equal((await wallet.getAccount("customer-b", destination.id)).balancePaise, 0);
  } finally {
    await pool.end();
  }
});
