import fs from "fs";
import path from "path";
import { createClient, type Client, type InValue, type Transaction } from "@libsql/client";
import { databaseAuthToken, databaseUrl, d1Config, isD1Database, isLibsqlDatabase } from "./config";
import { createD1Client, splitSqlScript, type D1Client, type Row, type SqlArg, type Tx } from "./d1";

export type { SqlArg, Tx };

type Statement = {
  all(...args: SqlArg[]): Row[];
  run(...args: SqlArg[]): unknown;
};

type LocalDatabase = {
  exec(sql: string): void;
  prepare(sql: string): Statement;
};

let remote: Client | null = null;
let local: LocalDatabase | null = null;
let d1: D1Client | null = null;
let queryListener: ((sql: string) => void) | null = null;

/** Test hook. Production leaves this unset. The SQL text is recorded; bound values are not. */
export function setDatabaseQueryListener(listener: ((sql: string) => void) | null): void {
  queryListener = listener;
}

function noteQuery(sql: string): void {
  queryListener?.(sql);
}

type OpenDatabase =
  | { kind: "d1"; client: D1Client }
  | { kind: "libsql"; client: Client }
  | { kind: "sqlite"; sqlite: LocalDatabase };

function localPath(): string {
  const url = databaseUrl();
  const file = url.startsWith("file:") ? url.slice("file:".length) : url;
  const name = path.basename(file);
  if (!name || name === "." || name === "..") {
    throw new Error("DATABASE_URL must name a database file inside data/.");
  }
  return path.join(process.cwd(), "data", name);
}

async function openLocal(): Promise<LocalDatabase> {
  const file = localPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const imported = (await import("node:sqlite")) as {
    DatabaseSync: new (filename: string) => LocalDatabase;
  };
  const db = new imported.DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}

function remoteClient(): Client {
  if (!remote) {
    const authToken = databaseAuthToken();
    if (!authToken) {
      throw new Error("DATABASE_AUTH_TOKEN is required when DATABASE_URL is a Turso libsql:// or https:// URL.");
    }
    remote = createClient({
      url: databaseUrl(),
      authToken,
    });
  }
  return remote;
}

function d1Client(): D1Client {
  if (!d1) {
    const config = d1Config();
    if (!config) throw new Error("Cloudflare D1 is not configured.");
    d1 = createD1Client(config);
  }
  return d1;
}

async function database(): Promise<OpenDatabase> {
  if (isD1Database()) return { kind: "d1", client: d1Client() };
  if (isLibsqlDatabase()) return { kind: "libsql", client: remoteClient() };
  if (!local) local = await openLocal();
  return { kind: "sqlite", sqlite: local };
}

function argsOf(args?: SqlArg[]): InValue[] {
  return (args ?? []) as InValue[];
}

function plainRows<T extends Row>(rows: T[]): T[] {
  return rows.map((row) => ({ ...row }));
}

export async function batchAll(statements: { sql: string; args?: SqlArg[] }[]): Promise<Row[][]> {
  if (!statements.length) return [];
  for (const statement of statements) noteQuery(statement.sql);
  const db = await database();
  if (db.kind === "d1") {
    return db.client.queryAll(statements.map((statement) => ({ sql: statement.sql, params: statement.args ?? [] })));
  }
  const rows: Row[][] = [];
  for (const statement of statements) {
    const args = statement.args ?? [];
    if (db.kind === "libsql") {
      const result = await db.client.execute({ sql: statement.sql, args: argsOf(args) });
      rows.push(plainRows(result.rows as unknown as Row[]));
    } else {
      rows.push(plainRows(db.sqlite.prepare(statement.sql).all(...args) as Row[]));
    }
  }
  return rows;
}

export async function all<T extends Row = Row>(sql: string, args: SqlArg[] = []): Promise<T[]> {
  noteQuery(sql);
  const db = await database();
  if (db.kind === "d1") return db.client.all<T>(sql, args);
  if (db.kind === "libsql") {
    const result = await db.client.execute({ sql, args: argsOf(args) });
    return plainRows(result.rows as unknown as T[]);
  }
  return plainRows(db.sqlite.prepare(sql).all(...args) as T[]);
}

export async function get<T extends Row = Row>(sql: string, args: SqlArg[] = []): Promise<T | undefined> {
  const rows = await all<T>(sql, args);
  return rows[0];
}

export async function run(sql: string, args: SqlArg[] = []): Promise<void> {
  noteQuery(sql);
  const db = await database();
  if (db.kind === "d1") {
    await db.client.run(sql, args);
    return;
  }
  if (db.kind === "libsql") {
    await db.client.execute({ sql, args: argsOf(args) });
    return;
  }
  db.sqlite.prepare(sql).run(...args);
}

export async function execScript(sql: string): Promise<void> {
  noteQuery(sql);
  const db = await database();
  if (db.kind === "d1") {
    await db.client.execScript(sql);
    return;
  }
  if (db.kind === "libsql") {
    await db.client.executeMultiple(sql);
    return;
  }
  db.sqlite.exec(sql);
}

export async function transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const db = await database();
  if (db.kind === "d1") return db.client.transaction(fn);
  if (db.kind === "libsql") {
    const tx: Transaction = await db.client.transaction("write");
    const wrapped: Tx = {
      async all<T extends Row = Row>(sql: string, args: SqlArg[] = []) {
        const result = await tx.execute({ sql, args: argsOf(args) });
        return plainRows(result.rows as unknown as T[]);
      },
      async run(sql, args = []) {
        await tx.execute({ sql, args: argsOf(args) });
      },
    };
    try {
      const value = await fn(wrapped);
      await tx.commit();
      return value;
    } catch (error) {
      if (!tx.closed) await tx.rollback();
      throw error;
    }
  }

  const handle = db.sqlite;
  handle.exec("BEGIN");
  const wrapped: Tx = {
    async all<T extends Row = Row>(sql: string, args: SqlArg[] = []) {
      return plainRows(handle.prepare(sql).all(...args) as T[]);
    },
    async run(sql, args = []) {
      handle.prepare(sql).run(...args);
    },
  };
  try {
    const value = await fn(wrapped);
    handle.exec("COMMIT");
    return value;
  } catch (error) {
    handle.exec("ROLLBACK");
    throw error;
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS labels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS custom_fields (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS custom_field_options (
  id TEXT PRIMARY KEY,
  field_id TEXT NOT NULL,
  label TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  list_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  phone_cell TEXT NOT NULL DEFAULT '',
  phone_home TEXT NOT NULL DEFAULT '',
  phone_work TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  work_order_number TEXT,
  invoice_number TEXT,
  piece_index INTEGER,
  piece_count INTEGER,
  size TEXT NOT NULL DEFAULT '',
  due_date TEXT,
  start_date TEXT,
  shared_mats TEXT NOT NULL DEFAULT '',
  art_description TEXT NOT NULL DEFAULT '',
  art_location TEXT NOT NULL DEFAULT '',
  art_condition TEXT NOT NULL DEFAULT '',
  connected_orders TEXT NOT NULL DEFAULT '',
  additional_contact TEXT NOT NULL DEFAULT '',
  working_notes TEXT NOT NULL DEFAULT '',
  auto_order_placed INTEGER NOT NULL DEFAULT 0,
  customer_record_id TEXT,
  trello_id TEXT,
  origin TEXT NOT NULL DEFAULT 'live',
  lifesaver_status_before TEXT,
  lifesaver_status_after TEXT,
  lifesaver_synced_at TEXT,
  lifesaver_synced_direction TEXT,
  sb_mat INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS cards_wo_piece
  ON cards(work_order_number, piece_index)
  WHERE work_order_number IS NOT NULL;
CREATE TABLE IF NOT EXISTS card_labels (
  card_id TEXT NOT NULL,
  label_id TEXT NOT NULL,
  PRIMARY KEY (card_id, label_id)
);
CREATE TABLE IF NOT EXISTS card_assignees (
  card_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (card_id, user_id)
);
CREATE TABLE IF NOT EXISTS card_field_values (
  card_id TEXT NOT NULL,
  field_id TEXT NOT NULL,
  option_label TEXT NOT NULL,
  PRIMARY KEY (card_id, field_id)
);
CREATE TABLE IF NOT EXISTS material_lines (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL,
  item_code TEXT NOT NULL,
  vendor TEXT NOT NULL DEFAULT '',
  stock_status TEXT NOT NULL,
  prior_status TEXT,
  ordered_by TEXT,
  ordered_at TEXT,
  description TEXT NOT NULL DEFAULT '',
  metal_override INTEGER
);
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_user_id TEXT,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  external_id TEXT
);
CREATE TABLE IF NOT EXISTS checklists (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  title TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS checklist_items (
  id TEXT PRIMARY KEY,
  checklist_id TEXT NOT NULL,
  text TEXT NOT NULL,
  checked INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  storage_key TEXT NOT NULL,
  is_cover INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS activity (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_user_id TEXT,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cards_invoice ON cards(invoice_number);
CREATE INDEX IF NOT EXISTS cards_list ON cards(list_id, position);
CREATE INDEX IF NOT EXISTS materials_card ON material_lines(card_id, position);
CREATE INDEX IF NOT EXISTS materials_status ON material_lines(stock_status);
CREATE TABLE IF NOT EXISTS in_stock_pulls (
  card_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  item_key TEXT NOT NULL,
  pulled INTEGER NOT NULL DEFAULT 0,
  pulled_by TEXT,
  pulled_at TEXT,
  PRIMARY KEY (card_id, kind, item_key)
);
CREATE INDEX IF NOT EXISTS activity_card ON activity(card_id, created_at);
CREATE INDEX IF NOT EXISTS notes_card ON notes(card_id, created_at);
CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  vendor TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  availability TEXT NOT NULL DEFAULT 'available',
  width TEXT NOT NULL DEFAULT '',
  height TEXT NOT NULL DEFAULT '',
  size_label TEXT NOT NULL DEFAULT '',
  pieces INTEGER,
  stick_lengths TEXT NOT NULL DEFAULT '',
  total_footage TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'in_stock',
  used_for TEXT NOT NULL DEFAULT '',
  used_work_order TEXT NOT NULL DEFAULT '',
  used_invoice TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  raw TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inventory_items_kind_status ON inventory_items(kind, status);
CREATE INDEX IF NOT EXISTS inventory_items_code_key ON inventory_items(code_key);
CREATE TABLE IF NOT EXISTS manual_order_lines (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  item_code TEXT NOT NULL,
  vendor TEXT NOT NULL DEFAULT '',
  size_text TEXT NOT NULL DEFAULT '',
  quantity TEXT NOT NULL DEFAULT '',
  work_order_number TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  stock_status TEXT NOT NULL DEFAULT 'not_in_stock',
  prior_status TEXT,
  ordered_by TEXT,
  ordered_at TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS manual_order_lines_status ON manual_order_lines(stock_status);
CREATE TABLE IF NOT EXISTS lifesaver_status_events (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  work_order_number TEXT NOT NULL,
  direction TEXT NOT NULL,
  from_list TEXT NOT NULL,
  to_list TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  lifesaver_status_before TEXT,
  lifesaver_status_after TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS lifesaver_events_pending ON lifesaver_status_events(status, created_at);
CREATE INDEX IF NOT EXISTS lifesaver_events_wo ON lifesaver_status_events(work_order_number, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS lifesaver_events_one_pending
  ON lifesaver_status_events(work_order_number)
  WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS completed_piece_events (
  card_id TEXT NOT NULL,
  year_month TEXT NOT NULL,
  first_completed_at TEXT NOT NULL,
  went_through_redo INTEGER NOT NULL DEFAULT 0,
  quality_excluded INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (card_id, year_month)
);
CREATE INDEX IF NOT EXISTS completed_piece_events_month ON completed_piece_events(year_month);
CREATE TABLE IF NOT EXISTS completed_month_totals (
  year_month TEXT PRIMARY KEY,
  piece_count INTEGER NOT NULL,
  goal INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
`;

export function migrationStatements(): string[] {
  return splitSqlScript(SCHEMA);
}

const DISCONTINUED = `
CREATE TABLE IF NOT EXISTS discontinued_mats (
  code TEXT PRIMARY KEY,
  raw_code TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`;

/** Migration `in_stock_pulls`: shop pull marks for In Stock mats and fillets. */
export const IN_STOCK_PULLS_MIGRATION = "in_stock_pulls";

/** Migration `inventory_items`: leftover mat pieces and fillet stock from the shop sheets. */
export const INVENTORY_ITEMS_MIGRATION = "inventory_items";

const INVENTORY_ITEMS = `
CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  vendor TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  availability TEXT NOT NULL DEFAULT 'available',
  width TEXT NOT NULL DEFAULT '',
  height TEXT NOT NULL DEFAULT '',
  size_label TEXT NOT NULL DEFAULT '',
  pieces INTEGER,
  stick_lengths TEXT NOT NULL DEFAULT '',
  total_footage TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'in_stock',
  used_for TEXT NOT NULL DEFAULT '',
  used_work_order TEXT NOT NULL DEFAULT '',
  used_invoice TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  raw TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inventory_items_kind_status ON inventory_items(kind, status);
CREATE INDEX IF NOT EXISTS inventory_items_code_key ON inventory_items(code_key);
`;

/** Migration `manual_order_lines`: materials staff add on To Order without a card line. */
export const MANUAL_ORDER_LINES_MIGRATION = "manual_order_lines";

const MANUAL_ORDER_LINES = `
CREATE TABLE IF NOT EXISTS manual_order_lines (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  item_code TEXT NOT NULL,
  vendor TEXT NOT NULL DEFAULT '',
  size_text TEXT NOT NULL DEFAULT '',
  quantity TEXT NOT NULL DEFAULT '',
  work_order_number TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  stock_status TEXT NOT NULL DEFAULT 'not_in_stock',
  prior_status TEXT,
  ordered_by TEXT,
  ordered_at TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS manual_order_lines_status ON manual_order_lines(stock_status);
`;

const COMPLETED_COUNTER = `
CREATE TABLE IF NOT EXISTS completed_piece_events (
  card_id TEXT NOT NULL,
  year_month TEXT NOT NULL,
  first_completed_at TEXT NOT NULL,
  went_through_redo INTEGER NOT NULL DEFAULT 0,
  quality_excluded INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (card_id, year_month)
);
CREATE INDEX IF NOT EXISTS completed_piece_events_month ON completed_piece_events(year_month);
CREATE TABLE IF NOT EXISTS completed_month_totals (
  year_month TEXT PRIMARY KEY,
  piece_count INTEGER NOT NULL,
  goal INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
`;

const IN_STOCK_PULLS = `
CREATE TABLE IF NOT EXISTS in_stock_pulls (
  card_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  item_key TEXT NOT NULL,
  pulled INTEGER NOT NULL DEFAULT 0,
  pulled_by TEXT,
  pulled_at TEXT,
  PRIMARY KEY (card_id, kind, item_key)
);
`;

async function addColumnIfMissing(table: string, column: string, definition: string): Promise<void> {
  try {
    const columns = await all<{ name: string }>(`pragma table_info(${table})`);
    if (columns.some((item) => String(item.name) === column)) return;
  } catch {
    // Fall through and try the alter. A duplicate-column error means it already exists.
  }
  try {
    await run(`alter table ${table} add column ${definition}`);
  } catch (error) {
    if (String(error).toLowerCase().includes("duplicate column")) return;
    throw error;
  }
}

export async function migrate(): Promise<void> {
  await execScript(SCHEMA);
  await execScript(DISCONTINUED);
  // Existing databases already have SCHEMA applied. Create the pull table on migrate
  // even when CREATE TABLE IF NOT EXISTS in SCHEMA was recorded under an older setup.
  await execScript(IN_STOCK_PULLS);
  // Existing databases already have SCHEMA applied. Create inventory on migrate
  // even when CREATE TABLE IF NOT EXISTS in SCHEMA was recorded under an older setup.
  await execScript(INVENTORY_ITEMS);
  // Existing databases already have SCHEMA applied. Create manual To Order lines
  // even when CREATE TABLE IF NOT EXISTS was recorded under an older setup.
  await execScript(MANUAL_ORDER_LINES);
  // Existing databases already have SCHEMA applied. Create the completed-piece
  // counter tables on migrate even when CREATE TABLE IF NOT EXISTS was recorded
  // under an older setup. These statements are idempotent and do not depend on
  // the version 7 Ordered History changes.
  await execScript(COMPLETED_COUNTER);
  await addColumnIfMissing("manual_order_lines", "customer_name", "customer_name TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing("cards", "email", "email TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing("cards", "phone_cell", "phone_cell TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing("cards", "phone_home", "phone_home TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing("cards", "phone_work", "phone_work TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing("cards", "working_notes", "working_notes TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing("cards", "auto_order_placed", "auto_order_placed INTEGER NOT NULL DEFAULT 0");
  await addColumnIfMissing("cards", "trello_id", "trello_id TEXT");
  await addColumnIfMissing("cards", "origin", "origin TEXT NOT NULL DEFAULT 'live'");
  await addColumnIfMissing("cards", "lifesaver_status_before", "lifesaver_status_before TEXT");
  await addColumnIfMissing("cards", "lifesaver_status_after", "lifesaver_status_after TEXT");
  await addColumnIfMissing("cards", "lifesaver_synced_at", "lifesaver_synced_at TEXT");
  await addColumnIfMissing("cards", "lifesaver_synced_direction", "lifesaver_synced_direction TEXT");
  await addColumnIfMissing("cards", "sb_mat", "sb_mat INTEGER NOT NULL DEFAULT 0");
  await addColumnIfMissing("cards", "went_through_redo", "went_through_redo INTEGER NOT NULL DEFAULT 0");
  await addColumnIfMissing("cards", "quality_excluded", "quality_excluded INTEGER NOT NULL DEFAULT 0");
  await addColumnIfMissing("notes", "external_id", "external_id TEXT");
  await addColumnIfMissing("material_lines", "prior_status", "prior_status TEXT");
  await addColumnIfMissing("material_lines", "ordered_by", "ordered_by TEXT");
  await addColumnIfMissing("material_lines", "ordered_at", "ordered_at TEXT");
  await addColumnIfMissing("material_lines", "description", "description TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing("material_lines", "metal_override", "metal_override INTEGER");
  // Lines marked ordered before ordered_at was kept. Prefer the card's last update.
  await run(
    `update material_lines
     set ordered_at = (select cards.updated_at from cards where cards.id = material_lines.card_id)
     where stock_status in ('ordered', 'backorder') and (ordered_at is null or ordered_at = '')`,
  );
  await run(
    `update manual_order_lines
     set ordered_at = updated_at
     where stock_status = 'ordered' and (ordered_at is null or ordered_at = '')`,
  );
  await addColumnIfMissing("users", "clerk_user_id", "clerk_user_id TEXT");
  await run(
    "create unique index if not exists users_clerk_user_id on users(clerk_user_id) where clerk_user_id is not null",
  );
  await run("CREATE UNIQUE INDEX IF NOT EXISTS cards_trello_id ON cards(trello_id) WHERE trello_id IS NOT NULL");
  await run("CREATE UNIQUE INDEX IF NOT EXISTS notes_external ON notes(card_id, external_id) WHERE external_id IS NOT NULL");
  // The allowlist has two roles. People who could sign in before Clerk keep full access.
  await run("update users set role = 'admin' where role not in ('admin', 'marketing')");
}

export function localDatabaseFile(): string {
  return localPath();
}
