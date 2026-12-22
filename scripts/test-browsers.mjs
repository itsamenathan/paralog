// Runs the browser tests against a fresh build, split into groups that run side
// by side. The tests in a group share one journal, so each group gets its own
// servers and data directory. Without groups the suite takes several times
// as long.
//
//   vp run test:e2e [chromium|webkit] [Playwright arguments, e.g. -g "signing out"]
import "./pinned-node.mjs";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const playwright = path.join(root, "node_modules", "@playwright", "test", "cli.js");
const GROUPS = 6;

const args = process.argv.slice(2);
const browser = ["chromium", "webkit"].includes(args[0]) ? args.shift() : "chromium";

// Held open together, so the same port is not handed out twice.
async function freePorts(count) {
  const probes = await Promise.all(Array.from({ length: count }, () => new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "0.0.0.0", () => resolve(probe));
  })));
  const ports = probes.map((probe) => probe.address().port);
  await Promise.all(probes.map((probe) => new Promise((resolve) => probe.close(resolve))));
  return ports;
}

function runGroup(name, ports, options, env = {}) {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, [playwright, "test", "--pass-with-no-tests", ...options, ...args], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        PARALOG_E2E_PORT: String(ports[0]),
        PARALOG_E2E_SW_PORT: String(ports[1]),
        PARALOG_E2E_DATA_DIR: `.test-data/e2e-${name}`,
        PARALOG_E2E_OUTPUT_DIR: `test-results/${name}`,
        ...env,
      },
    });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
    child.once("error", (error) => resolve({ name, ok: false, output: String(error) }));
    child.once("exit", (code) => resolve({ name, ok: code === 0, output }));
  });
}

const started = performance.now();
const built = spawnSync(process.execPath, [path.join(root, "node_modules", "vite-plus", "bin", "vp"), "build"], { cwd: root, encoding: "utf8" });
if (built.status !== 0) {
  console.error(built.stdout, built.stderr);
  process.exit(1);
}

const ports = await freePorts((GROUPS + 1) * 2);
const runs = Array.from({ length: GROUPS }, (_, index) => runGroup(String(index + 1), ports.splice(0, 2), [
  `--project=${browser}`, `--project=${browser}-service-worker`, `--shard=${index + 1}/${GROUPS}`,
]));
runs.push(runGroup("dev-server", ports, ["--project=dev-server"], { PARALOG_E2E_DEV_SERVER: "1" }));

const results = await Promise.all(runs);
let passed = 0;
for (const { name, ok, output } of results) {
  passed += Number(/(\d+) passed/.exec(output)?.[1] ?? 0);
  if (!ok) console.error(`\n===== group ${name} failed =====\n${output}`);
}
const failed = results.filter((result) => !result.ok);
console.log(`${passed} browser tests passed${failed.length ? `; failures in group ${failed.map((result) => result.name).join(", ")}, traces in test-results/` : ""} (${browser}, ${Math.round((performance.now() - started) / 1000)} s)`);
if (!passed && !failed.length) console.error("No test matched.");
process.exitCode = failed.length || !passed ? 1 : 0;
