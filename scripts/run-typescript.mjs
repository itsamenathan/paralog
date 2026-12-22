// Runs a TypeScript module that uses the "@/" aliases, without a build:
// `node scripts/run-typescript.mjs <file> [arguments]`. The module sees the
// arguments as if it had been started directly.
import "./pinned-node.mjs";
import path from "node:path";
import process from "node:process";
import { runnerImport } from "vite-plus";

const root = path.resolve(import.meta.dirname, "..");
const [, , file, ...args] = process.argv;
process.argv = [process.argv[0], path.resolve(file), ...args];
await runnerImport(path.resolve(file), { root, configFile: false, logLevel: "error", resolve: { alias: { "@": root } } });
