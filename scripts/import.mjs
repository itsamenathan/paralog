// Runs the Import command from a source checkout: builds it, then runs it with
// the arguments given. `mise run import -- <folder> [--dry-run]`.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { buildImport } from "./build-import.mjs";

const root = path.resolve(import.meta.dirname, "..");
const bundle = path.join(root, "node_modules", ".cache", "paralog", "import.mjs");
fs.mkdirSync(path.dirname(bundle), { recursive: true });
await buildImport(bundle);
const result = spawnSync(process.execPath, ["--no-warnings", bundle, ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
process.exit(result.status ?? 1);
