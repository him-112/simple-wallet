import assert from "node:assert/strict";
import test from "node:test";
import { newDb } from "pg-mem";
import { AuthError, AuthService } from "../src/modules/auth/auth.service.js";

/** Creates an isolated authentication service backed by an in-memory database. */
function authenticationService() {
  const memory = newDb();
  memory.public.none(`
    CREATE TABLE customers (
      id TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE api_keys (
      key_hash CHAR(64) PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  const { Pool } = memory.adapters.createPg();
  const pool = new Pool();
  return { pool, auth: new AuthService(pool) };
}

test("rotates an authentication key and rejects the old key", async () => {
  const { pool, auth } = authenticationService();
  try {
    const initial = await auth.createCustomer("customer-a");
    assert.equal(await auth.authenticate(initial.authKey), "customer-a");

    const refreshed = await auth.refresh(initial.authKey);
    assert.notEqual(refreshed.authKey, initial.authKey);
    await assert.rejects(
      auth.authenticate(initial.authKey),
      (error: unknown) => error instanceof AuthError && error.code === "UNAUTHORIZED",
    );
    assert.equal(await auth.authenticate(refreshed.authKey), "customer-a");
  } finally {
    await pool.end();
  }
});
