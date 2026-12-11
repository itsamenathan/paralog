import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import fs from "node:fs";
import path from "node:path";
import * as schema from "@/lib/db/schema";
import { log } from "@/lib/log";

// Everything the journal keeps lives under one data directory: PARALOG_DATA_DIR,
// or ./data when it is not set. Tests open the store on a temporary directory
// with useDataDir instead, so they never touch the real one.
export function dataLocations(root: string) {
  const resolved = path.resolve(root);
  return { dataDir: resolved, dbPath: path.join(resolved, "journal.db"), attachmentsDir: path.join(resolved, "attachments") };
}

const globalState = globalThis as typeof globalThis & { __paralogDatabase?: DatabaseState; __paralogDataDir?: string };

function activeRoot() {
  return globalState.__paralogDataDir || process.env.PARALOG_DATA_DIR || path.join(process.cwd(), "data");
}

export const dataDir = () => dataLocations(activeRoot()).dataDir;
export const dbPath = () => dataLocations(activeRoot()).dbPath;
export const attachmentsDir = () => dataLocations(activeRoot()).attachmentsDir;

type ParalogDatabase = BetterSQLite3Database<typeof schema>;
type DatabaseState = {
  dbPath: string;
  sqlite: Database.Database;
  database: ParalogDatabase;
  migrated: boolean;
};

// Points the store at another data directory (or back at the configured one
// with no argument). The database opened for the previous directory is closed;
// the next use opens, and migrates, the one for the new directory.
export function useDataDir(root?: string) {
  globalState.__paralogDataDir = root ? path.resolve(root) : undefined;
  closeDatabase();
}

export function closeDatabase() {
  globalState.__paralogDatabase?.sqlite.close();
  globalState.__paralogDatabase = undefined;
}

function state() {
  const locations = dataLocations(activeRoot());
  if (globalState.__paralogDatabase && globalState.__paralogDatabase.dbPath !== locations.dbPath) closeDatabase();
  if (!globalState.__paralogDatabase) {
    fs.mkdirSync(locations.dataDir, { recursive: true });
    const sqlite = new Database(locations.dbPath);
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("busy_timeout = 5000");
    globalState.__paralogDatabase = {
      dbPath: locations.dbPath,
      sqlite,
      database: drizzle(sqlite, { schema }),
      migrated: false,
    };
  }
  return globalState.__paralogDatabase;
}

export function db() {
  migrateDatabase();
  return state().database;
}

function migrationCount(sqlite: Database.Database) {
  const table = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get();
  if (!table) return 0;
  return (sqlite.prepare("SELECT COUNT(*) AS count FROM __drizzle_migrations").get() as { count: number }).count;
}

export function migrateDatabase() {
  const current = state();
  if (current.migrated) return;
  const migrationsFolder = path.join(process.cwd(), "drizzle");
  try {
    const before = migrationCount(current.sqlite);
    migrate(current.database, { migrationsFolder });
    const applied = migrationCount(current.sqlite) - before;
    current.migrated = true;
    if (applied > 0) {
      log.info(`Paralog database: applied ${applied} migration${applied === 1 ? "" : "s"} to ${current.dbPath}.`);
    } else {
      log.info(`Paralog database: schema is up to date at ${current.dbPath}.`);
    }
  } catch (error) {
    log.error(`Failed to migrate Paralog database at ${current.dbPath}.`, error);
    throw error;
  }
}
