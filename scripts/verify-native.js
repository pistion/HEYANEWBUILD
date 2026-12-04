#!/usr/bin/env node
// Verifies that the native / platform-specific dependencies load on this machine.
// Run after `npm ci`:  node scripts/verify-native.js
// Exits 1 with diagnostics if anything fails. Never touches application data:
// better-sqlite3 is exercised against a throwaway file in the OS temp directory.
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { execFileSync } from "child_process";

const require = createRequire(import.meta.url);
const failures = [];

const which = (cmd) => {
  try {
    const out = execFileSync(process.platform === "win32" ? "where" : "which", [cmd], {
      stdio: ["ignore", "pipe", "ignore"]
    });
    return out.toString().trim().split(/\r?\n/)[0];
  } catch {
    return null;
  }
};

const check = (name, fn) => {
  try {
    const detail = fn();
    console.log(`[ok]   ${name}${detail ? ` - ${detail}` : ""}`);
  } catch (err) {
    failures.push(name);
    console.error(`[FAIL] ${name} - ${err && err.message ? err.message : err}`);
  }
};

console.log(`node ${process.version} (ABI ${process.versions.modules}) ${process.platform}-${process.arch}`);

check("better-sqlite3", () => {
  const Database = require("better-sqlite3");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "heya-native-"));
  const file = path.join(dir, "check.sqlite");
  try {
    const db = new Database(file);
    const mode = db.pragma("journal_mode = WAL", { simple: true });
    db.exec("CREATE TABLE t (v TEXT)");
    db.prepare("INSERT INTO t (v) VALUES (?)").run("ok");
    const row = db.prepare("SELECT v FROM t").get();
    const version = db.prepare("SELECT sqlite_version() AS v").get().v;
    db.close();
    if (row.v !== "ok") throw new Error("round-trip query returned unexpected data");
    if (mode !== "wal") throw new Error(`journal_mode is ${mode}, expected wal`);
    const pkg = require("better-sqlite3/package.json");
    return `v${pkg.version}, SQLite ${version}, WAL ok`;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

check("esbuild", () => {
  const esbuild = require("esbuild");
  const out = esbuild.transformSync("const a = <b />;", { loader: "jsx" });
  if (!out.code.includes("createElement")) throw new Error("JSX transform produced unexpected output");
  return `v${esbuild.version}`;
});

check("sass", () => {
  const sass = require("sass");
  const out = sass.compileString("$c: #123; a { color: $c; }");
  if (!out.css.includes("#123")) throw new Error("SCSS compile produced unexpected output");
  return `v${sass.info.split(/\s+/)[1] || "?"}`;
});

if (failures.length) {
  console.error("\nNative dependency check failed. Diagnostics:");
  console.error(`  node binary      : ${process.execPath}`);
  console.error(`  npm_config_build_from_source: ${process.env.npm_config_build_from_source || "(unset)"}`);
  for (const tool of ["npm", "python3", "make", "g++", "cc"]) {
    console.error(`  ${tool.padEnd(16)} : ${which(tool) || "NOT FOUND on PATH"}`);
  }
  console.error(`  PATH             : ${process.env.PATH || "(empty)"}`);
  const bin = path.join(process.cwd(), "node_modules", "better-sqlite3", "build", "Release", "better_sqlite3.node");
  console.error(`  better_sqlite3.node present: ${fs.existsSync(bin)} (${bin})`);
  console.error("\nFix: rerun `npm ci --omit=dev` with network access to github.com (prebuilt binaries),");
  console.error("or install build tools (sudo apt-get install -y python3 make g++) and rerun. See docs/DEPLOYMENT.md.");
  process.exit(1);
}

console.log("All native dependencies load correctly.");
