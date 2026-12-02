import type { Pool, PoolClient } from "pg";

/** Defines the database operations used by application services. */
export type Database = Pick<Pool, "connect" | "query" | "end">;

/** Defines the transactional database operations used by application services. */
export type DbClient = Pick<PoolClient, "query" | "release">;

/** Represents the public view of a wallet account. */
export type Account = {
  id: string;
  customerId: string;
  balancePaise: number;
};
