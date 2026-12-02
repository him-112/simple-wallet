import { createHash, randomBytes } from "node:crypto";
import type { Database, DbClient } from "../../database/types.js";

const KEY_LIFETIME_MONTHS = 1;

type ApiKeyRow = { customer_id: string; expires_at: Date };

export type AuthSession = {
  authKey: string;
  expiresAt: Date;
};

export class AuthError extends Error {
  constructor(public readonly code: "CUSTOMER_EXISTS" | "UNAUTHORIZED", message: string) {
    super(message);
  }
}

/** Produces an opaque, high-entropy bearer token for a customer. */
function createAuthKey(): string {
  return randomBytes(32).toString("base64url");
}

/** Creates a deterministic hash suitable for storing an auth key without storing the key itself. */
function hashAuthKey(authKey: string): string {
  return createHash("sha256").update(authKey).digest("hex");
}

/** Returns the date exactly one calendar month after the given date. */
function oneMonthFrom(now: Date): Date {
  const expiry = new Date(now);
  expiry.setMonth(expiry.getMonth() + KEY_LIFETIME_MONTHS);
  return expiry;
}

/** Extracts a bearer token from an HTTP Authorization header. */
export function bearerToken(authorization: string | undefined): string | undefined {
  if (!authorization?.startsWith("Bearer ")) return undefined;
  const token = authorization.slice("Bearer ".length).trim();
  return token === "" ? undefined : token;
}

/** Manages customer bearer keys and their rotation. */
export class AuthService {
  constructor(private readonly db: Database) {}

  /** Registers a customer and issues their first one-month bearer key. */
  async createCustomer(customerId: string): Promise<AuthSession> {
    const client = await this.db.connect();
    let transactionStarted = false;
    try {
      await client.query("BEGIN");
      transactionStarted = true;
      const result = await client.query<{ id: string }>(
        "INSERT INTO customers (id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id",
        [customerId],
      );
      if (!result.rows[0]) throw new AuthError("CUSTOMER_EXISTS", "Customer already exists");
      const session = await this.insertKey(client, customerId);
      await client.query("COMMIT");
      return session;
    } catch (error) {
      if (transactionStarted) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /** Returns the customer ID for a current bearer key. */
  async authenticate(authKey: string): Promise<string> {
    const result = await this.db.query<ApiKeyRow>(
      `SELECT customer_id, expires_at
       FROM api_keys
       WHERE key_hash = $1 AND expires_at > NOW()`,
      [hashAuthKey(authKey)],
    );
    if (!result.rows[0]) throw new AuthError("UNAUTHORIZED", "Authentication key is missing, invalid, or expired");
    return result.rows[0].customer_id;
  }

  /** Rotates a current bearer key, invalidating the old key and extending access by one month. */
  async refresh(authKey: string): Promise<AuthSession> {
    const client = await this.db.connect();
    let transactionStarted = false;
    try {
      await client.query("BEGIN");
      transactionStarted = true;
      const keyHash = hashAuthKey(authKey);
      const result = await client.query<ApiKeyRow>(
        `SELECT customer_id, expires_at
         FROM api_keys
         WHERE key_hash = $1 AND expires_at > NOW()
         FOR UPDATE`,
        [keyHash],
      );
      const currentKey = result.rows[0];
      if (!currentKey) throw new AuthError("UNAUTHORIZED", "Authentication key is missing, invalid, or expired");
      const session = await this.insertKey(client, currentKey.customer_id);
      await client.query("DELETE FROM api_keys WHERE key_hash = $1", [keyHash]);
      await client.query("COMMIT");
      return session;
    } catch (error) {
      if (transactionStarted) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /** Persists a hashed auth key and returns the one-time plaintext response payload. */
  private async insertKey(client: DbClient, customerId: string): Promise<AuthSession> {
    const authKey = createAuthKey();
    const expiresAt = oneMonthFrom(new Date());
    await client.query(
      "INSERT INTO api_keys (key_hash, customer_id, expires_at) VALUES ($1, $2, $3)",
      [hashAuthKey(authKey), customerId, expiresAt],
    );
    return { authKey, expiresAt };
  }
}
