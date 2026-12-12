import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool, type PoolClient } from "pg";
import { OpsError } from "./validation";

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 15_000,
  idle_in_transaction_session_timeout: 15_000,
});

pool.on("error", () => {
  // An idle connection can disappear after a database restart. The pool replaces it on demand.
});

type Database = Pick<PoolClient, "query">;
export type { Database };

export function requireDatabase(): void {
  if (!process.env.DATABASE_URL) throw new OpsError(503, "数据库未配置");
}

export async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  requireDatabase();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    try {
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    client.release();
  }
}

export async function migrate(): Promise<void> {
  requireDatabase();
  const sql = await readFile(path.join(process.cwd(), "database/migrations/001_growth_ops.sql"), "utf8");
  const client = await pool.connect();
  try {
    await client.query(sql);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
