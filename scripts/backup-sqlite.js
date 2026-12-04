#!/usr/bin/env node
// Consistent, WAL-aware backup of a live SQLite database.
//
//   node scripts/backup-sqlite.js <source.sqlite> <destination.sqlite>
//
// Uses SQLite's online backup API (better-sqlite3 db.backup), which copies a
// consistent snapshot that includes committed data still in the -wal file,
// while the application keeps running. The source is opened read-only and is
// never modified. Run it as the same OS user that owns the database so no
// -shm/-wal files are created with the wrong owner.
import fs from "fs";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");

const [source, destination] = process.argv.slice(2);
if (!source || !destination) {
  console.error("Usage: node scripts/backup-sqlite.js <source.sqlite> <destination.sqlite>");
  process.exit(2);
}

const src = path.resolve(source);
const dest = path.resolve(destination);

if (!fs.existsSync(src)) {
  console.error(`[backup] source database not found: ${src}`);
  process.exit(1);
}
if (fs.existsSync(dest)) {
  console.error(`[backup] refusing to overwrite existing file: ${dest}`);
  process.exit(1);
}
if (src === dest) {
  console.error("[backup] source and destination are the same file");
  process.exit(1);
}

fs.mkdirSync(path.dirname(dest), { recursive: true });

const db = new Database(src, { readonly: true, fileMustExist: true });
db.pragma("busy_timeout = 10000");

try {
  await db.backup(dest);
} finally {
  db.close();
}

// Make the backup one self-contained file (no -wal/-shm next to it).
// This only changes the copy; the app switches back to WAL when it opens a restored file.
const copy = new Database(dest, { fileMustExist: true });
try {
  copy.pragma("journal_mode = DELETE");
  const result = copy.pragma("integrity_check", { simple: true });
  if (result !== "ok") {
    console.error(`[backup] integrity_check failed on backup: ${result}`);
    process.exit(1);
  }
  const tables = copy.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get().n;
  const size = fs.statSync(dest).size;
  console.log(`[backup] ok ${dest} (${size} bytes, ${tables} tables, integrity ok)`);
} finally {
  copy.close();
}
