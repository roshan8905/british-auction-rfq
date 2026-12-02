import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { SCHEMA_SQL } from "./schema.js";

export type DB = Database.Database;

/**
 * Opens (and creates if needed) the SQLite database and applies the schema.
 * Pass ":memory:" for tests.
 */
export function createDatabase(filename?: string): DB {
  const file = filename ?? process.env.DATABASE_PATH ?? path.resolve(process.cwd(), "data", "auction.db");

  if (file !== ":memory:") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  const db = new Database(file);
  db.pragma("foreign_keys = ON");
  if (file !== ":memory:") {
    db.pragma("journal_mode = WAL");
  }
  db.exec(SCHEMA_SQL);
  return db;
}
