// Imported first by every script that touches better-sqlite3, which is built
// for one Node version. When the shell's Node is another one, the script runs
// again under the version in .node-version, so it works whether or not `vp env
// on` manages Node on this machine.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const pinned = fs.readFileSync(path.join(import.meta.dirname, "..", ".node-version"), "utf8").trim();
const major = (version) => version.split(".")[0];

// `vp run` puts the project's own vp first on the PATH, and that one can neither
// manage Node versions nor install before node_modules exists.
process.env.PATH = (process.env.PATH ?? "").split(path.delimiter).filter((entry) => !entry.includes("node_modules")).join(path.delimiter);

if (major(process.versions.node) !== major(pinned)) {
  const rerun = spawnSync("vp", ["env", "exec", "--node", pinned, "node", ...process.argv.slice(1)], { stdio: "inherit" });
  if (rerun.error) {
    console.error(`Paralog runs on Node ${pinned}, this is ${process.version}, and vp is not installed to fetch it: https://viteplus.dev/guide/`);
    process.exit(1);
  }
  process.exit(rerun.status ?? 1);
}
