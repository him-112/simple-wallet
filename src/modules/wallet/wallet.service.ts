import { randomUUID } from "node:crypto";
import type { Account, Database, DbClient } from "../../database/types.js";

type AccountRow = { id: string; customer_id: string; balance_paise: string | number };
type WalletErrorCode =
  | "ACCOUNT_NOT_FOUND"
  | "INSUFFICIENT_FUNDS"
  | "INVALID_AMOUNT"
  | "INVALID_TRANSFER";

const ACCOUNT_COLUMNS = "id, customer_id, balance_paise";

export class WalletError extends Error {
  constructor(public readonly code: WalletErrorCode, message: string) {
    super(message);
  }
}

/** Converts a database account row into the API's camel-cased account model. */
function accountFrom(row: AccountRow): Account {
  const balancePaise = Number(row.balance_paise);
  if (!Number.isSafeInteger(balancePaise) || balancePaise < 0) {
    throw new Error("Database returned an invalid account balance");
  }
  return { id: row.id, customerId: row.customer_id, balancePaise };
}

/** Rejects values that cannot safely represent a positive paise amount. */
function assertPositivePaise(amountPaise: number): void {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new WalletError("INVALID_AMOUNT", "amountPaise must be a positive safe integer");
  }
}

/** Handles account balances and transactional money movements. */
export class WalletService {
  constructor(private readonly db: Database) {}

  /** Creates a new zero-balance account for the supplied customer. */
  async createAccount(customerId: string): Promise<Account> {
    const id = randomUUID();
    const result = await this.db.query<AccountRow>(
      `INSERT INTO accounts (id, customer_id) VALUES ($1, $2) RETURNING ${ACCOUNT_COLUMNS}`,
      [id, customerId],
    );
    return accountFrom(result.rows[0]);
  }

  /** Returns one of a customer's accounts without exposing other customers' accounts. */
  async getAccount(customerId: string, id: string): Promise<Account> {
    const result = await this.db.query<AccountRow>(
      `SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE id = $1 AND customer_id = $2`,
      [id, customerId],
    );
    if (!result.rows[0]) throw new WalletError("ACCOUNT_NOT_FOUND", "Account not found");
    return accountFrom(result.rows[0]);
  }

  /** Adds a positive paise amount to one of a customer's accounts. */
  async deposit(customerId: string, id: string, amountPaise: number): Promise<Account> {
    assertPositivePaise(amountPaise);
    const result = await this.db.query<AccountRow>(
      `UPDATE accounts
       SET balance_paise = balance_paise + $2
       WHERE id = $1 AND customer_id = $3
       RETURNING ${ACCOUNT_COLUMNS}`,
      [id, amountPaise, customerId],
    );
    if (!result.rows[0]) throw new WalletError("ACCOUNT_NOT_FOUND", "Account not found");
    return accountFrom(result.rows[0]);
  }

  /** Moves paise atomically between two distinct accounts without allowing an overdraft. */
  async transfer(customerId: string, fromAccountId: string, toAccountId: string, amountPaise: number): Promise<void> {
    assertPositivePaise(amountPaise);
    if (fromAccountId === toAccountId) {
      throw new WalletError("INVALID_TRANSFER", "Source and destination accounts must differ");
    }

    const client = await this.db.connect();
    let transactionStarted = false;
    try {
      await client.query("BEGIN");
      transactionStarted = true;
      const accounts = await this.lockAccounts(client, fromAccountId, toAccountId);
      const accountsById = new Map(accounts.map((account) => [account.id, account]));
      const source = accountsById.get(fromAccountId)!;
      const destination = accountsById.get(toAccountId)!;
      if (source.customerId !== customerId) {
        throw new WalletError("ACCOUNT_NOT_FOUND", "Account not found");
      }
      if (source.balancePaise < amountPaise) {
        throw new WalletError("INSUFFICIENT_FUNDS", "Insufficient funds");
      }
      await client.query(
        "UPDATE accounts SET balance_paise = $2 WHERE id = $1",
        [fromAccountId, source.balancePaise - amountPaise],
      );
      await client.query(
        "UPDATE accounts SET balance_paise = $2 WHERE id = $1",
        [toAccountId, destination.balancePaise + amountPaise],
      );
      await client.query("COMMIT");
    } catch (error) {
      if (transactionStarted) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /** Locks both accounts in a stable order to prevent concurrent transfer races and deadlocks. */
  private async lockAccounts(client: DbClient, fromAccountId: string, toAccountId: string): Promise<Account[]> {
    const result = await client.query<AccountRow>(
      `SELECT ${ACCOUNT_COLUMNS}
       FROM accounts
       WHERE id IN ($1, $2)
       ORDER BY id
       FOR UPDATE`,
      [fromAccountId, toAccountId],
    );
    if (result.rows.length !== 2) throw new WalletError("ACCOUNT_NOT_FOUND", "Account not found");
    return result.rows.map(accountFrom);
  }
}
