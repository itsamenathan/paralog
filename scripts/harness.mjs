// Test harness for agents working in a git worktree: a throwaway ./data filled
// with a fictional journal, a known password, and a server on a port that is
// unique to this worktree. Run it with `vp run harness <command>`, or, before
// anything is installed, `node scripts/harness.mjs setup`.
//
//   setup                install dependencies if they changed, then reset
//   reset                wipe ./data and seed it again (stop the server first)
//   dev [--background]   run the dev server on this worktree's port
//   preview [--background]
//                        build, then run the production server on that port
//                        (the service worker and installable PWA need this)
//   stop                 stop this worktree's server and remove its https address
//   status               say whether the server is running and where
//   info                 print data/harness.json (URL, password, sample Import folder)
//   https [off]          publish the running server on your tailnet over https, or remove it
//
// Reset only deletes a data directory the harness made (it holds harness.json)
// or one that is empty, so it can never wipe a real journal.
import "./pinned-node.mjs";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { isAlive, kill, portAvailable, readJson, responds, serverArguments, serverEnvironment, stopServer, vp, waitUntilReady } from "./app-server.mjs";

const root = fs.realpathSync(path.resolve(import.meta.dirname, ".."));
const dataDir = path.join(root, "data");
const markerPath = path.join(dataDir, "harness.json");
const statePath = path.join(dataDir, "harness-server.json");
const sampleImportDir = path.join(root, ".test-data", "sample-import");
const PASSWORD = "paralog";
const AUTH_SECRET = "paralog-harness-secret-not-for-production";

// A stable port per worktree, so several can run side by side. Not 3000/3001:
// the Playwright config and `vp run test:start` default to those.
function harnessPort(dir = root) {
  const hash = createHash("sha256").update(dir).digest().readUInt32BE(0);
  return 4200 + (hash % 700);
}
// tailscale serve cannot reuse the dev port itself: the server listens on every interface, tailnet address included.
const httpsPort = (port) => port + 10000;

const port = harnessPort();
const url = `http://localhost:${port}`;

function runningServer() {
  const state = readJson(statePath);
  if (state && isAlive(state.pid)) return state;
  if (state) fs.rmSync(statePath, { force: true });
  return null;
}

// ---------- tailscale ----------

function tailscale(...args) {
  return spawnSync("tailscale", args, { encoding: "utf8" });
}

function serveOff() {
  tailscale("serve", `--https=${httpsPort(port)}`, "off");
}

// Returns the https URL, or throws with tailscale's own message.
function serveOn() {
  const probe = tailscale("version");
  if (probe.error) throw new Error("tailscale not found on PATH");
  const served = tailscale("serve", "--bg", `--https=${httpsPort(port)}`, `http://127.0.0.1:${port}`);
  if (served.status !== 0) throw new Error((served.stderr || served.stdout || "tailscale serve failed").trim());
  const status = tailscale("status", "--json");
  const host = JSON.parse(status.stdout).Self.DNSName.replace(/\.$/, "");
  return `https://${host}:${httpsPort(port)}`;
}

// Never fatal: the server is useful over http even when https is not.
function publishHttps() {
  if (process.env.HARNESS_HTTPS === "0") return null;
  try {
    const address = serveOn();
    console.log(`https (tailnet): ${address}`);
    return address;
  } catch (error) {
    console.error(`No https: ${error.message} (run 'sudo tailscale set --operator=$USER' once; HARNESS_HTTPS=0 hides this)`);
    return null;
  }
}

// ---------- dependencies ----------

// Skips the install when it already ran for this lockfile and Node ABI (native
// modules are built for one). A stamp from another Node means node_modules is
// rebuilt from scratch, because an install alone keeps the modules it finds.
function install() {
  const stampPath = path.join(root, "node_modules", ".harness-install");
  const lockHash = createHash("sha256").update(fs.readFileSync(path.join(root, "pnpm-lock.yaml"))).digest("hex");
  const stamp = `${lockHash} ${process.versions.modules}`;
  const previous = fs.existsSync(stampPath) ? fs.readFileSync(stampPath, "utf8") : "";
  if (previous === stamp) {
    console.log("Dependencies are up to date; skipping the install.");
    return;
  }
  if (previous.split(" ")[1] !== process.versions.modules) fs.rmSync(path.join(root, "node_modules"), { recursive: true, force: true });
  fs.rmSync(stampPath, { force: true });
  const installed = spawnSync("vp", ["install", "--frozen-lockfile"], { cwd: root, stdio: "inherit" });
  if (installed.status !== 0) throw new Error("vp install failed.");
  fs.writeFileSync(stampPath, stamp);
}

// ---------- data ----------

function assertSafeToWipe() {
  if (!fs.existsSync(dataDir) || fs.readdirSync(dataDir).length === 0 || fs.existsSync(markerPath)) return;
  throw new Error(`${dataDir} holds data the harness did not create (no harness.json), so it will not delete it.`);
}

async function reset() {
  if (runningServer()) throw new Error("The server is running. Stop it with `vp run harness stop`, reset, then start it again.");
  if (process.env.PARALOG_DATA_DIR) throw new Error("Unset PARALOG_DATA_DIR: the harness only manages ./data in this worktree.");
  assertSafeToWipe();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const seeded = spawnSync(process.execPath, [path.join(root, "scripts", "run-typescript.mjs"), path.join(root, "scripts", "harness-seed.ts")], {
    cwd: root, // migrations are read from ./drizzle relative to the working directory
    stdio: "inherit",
    env: { ...process.env, PARALOG_DATA_DIR: dataDir, PARALOG_LOG_LEVEL: "warn", HARNESS_SAMPLE_IMPORT_DIR: sampleImportDir },
  });
  if (seeded.status !== 0) {
    fs.rmSync(dataDir, { recursive: true, force: true });
    throw new Error("Seeding failed.");
  }
  fs.writeFileSync(markerPath, `${JSON.stringify(info(), null, 2)}\n`);
  printInfo();
}

function info() {
  return {
    url,
    port,
    httpsPort: httpsPort(port),
    password: PASSWORD,
    dataDir,
    sampleImport: sampleImportDir,
    importCommand: `vp run import ${path.relative(root, sampleImportDir)} --dry-run`,
  };
}

function printInfo() {
  const details = readJson(markerPath) ?? info();
  console.log(`URL:      ${details.url}`);
  console.log(`Password: ${details.password}`);
  console.log(`Data:     ${details.dataDir}`);
  console.log(`Import:   ${details.importCommand}  (sample files in ${details.sampleImport})`);
}

// ---------- servers ----------

const serverEnv = (mode) => serverEnvironment({ mode, port, dataDir, password: PASSWORD, authSecret: AUTH_SECRET });

function build() {
  const built = spawnSync(process.execPath, [vp, "build"], { cwd: root, stdio: "inherit", env: serverEnv("production") });
  if (built.status !== 0) throw new Error("Build failed.");
}

async function launch(mode, { background }) {
  const existing = runningServer();
  if (existing) {
    console.log(`A ${existing.mode} server is already running in this worktree: ${url} (vp run harness stop, to start another)`);
    return null;
  }
  if (!fs.existsSync(markerPath)) throw new Error("No harness data yet. Run `vp run harness setup` first.");
  if (!await portAvailable(port)) throw new Error(`Port ${port} is in use by something the harness did not start. Stop it first.`);
  if (mode === "preview") build();

  const log = path.join(dataDir, `${mode}.log`);
  const output = background ? fs.openSync(log, "w") : "inherit";
  const nodeEnv = mode === "preview" ? "production" : "development";
  // Its own process group, so `stop` ends the whole tree (vp starts the dev server as a child).
  const child = spawn(process.execPath, serverArguments(nodeEnv), {
    cwd: root,
    detached: true,
    stdio: background ? ["ignore", output, output] : ["ignore", "inherit", "inherit"],
    env: serverEnv(nodeEnv),
  });
  if (background) {
    fs.closeSync(output);
    child.unref();
  }
  fs.writeFileSync(statePath, JSON.stringify({ pid: child.pid, mode, port, startedAt: new Date().toISOString() }));
  return { child, log };
}

async function serve(mode, { background }) {
  const started = await launch(mode, { background });
  if (!started) return;
  const { child, log } = started;
  // Before the wait below, so interrupting a slow start does not leave the server behind.
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let interrupted = false;
  if (!background) {
    // SIGHUP is a closed terminal, which the server's own process group would not otherwise hear about.
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      process.once(signal, () => {
        interrupted = true;
        kill(child.pid);
      });
    }
  }

  if (!await waitUntilReady({ pid: child.pid, port, timeout: 180_000 })) {
    kill(child.pid);
    fs.rmSync(statePath, { force: true });
    if (interrupted) return;
    throw new Error(`The server did not start.${background ? ` See ${log}` : ""}`);
  }
  console.log(`Running: ${url}  password: ${PASSWORD}${background ? `  (output in ${path.relative(root, log)}; stop it with \`vp run harness stop\`)` : ""}`);
  publishHttps();
  if (background) return;

  // Foreground: stay until the server exits, and take the https address down with it.
  await exited;
  serveOff();
  fs.rmSync(statePath, { force: true });
}

async function stop() {
  const state = runningServer();
  if (!state) {
    serveOff();
    console.log("No server running in this worktree.");
    return;
  }
  if (!await stopServer(state.pid)) {
    console.error(`Still running: ${state.pid}`);
    process.exitCode = 1;
    return;
  }
  serveOff();
  fs.rmSync(statePath, { force: true });
  console.log("Stopped.");
}

async function status() {
  const state = runningServer();
  if (!state) {
    console.log("No server running in this worktree.");
    process.exitCode = 1;
    return;
  }
  console.log(`${state.mode} server: ${(await responds(port)) ? "ready" : "starting"}`);
  printInfo();
}

// ---------- commands ----------

const [command, ...rest] = process.argv.slice(2);
const background = rest.includes("--background");

try {
  if (command === "setup") {
    install();
    await reset();
  } else if (command === "reset") await reset();
  else if (command === "dev" || command === "preview") await serve(command, { background });
  else if (command === "stop") await stop();
  else if (command === "status") await status();
  else if (command === "info") {
    if (!fs.existsSync(markerPath)) throw new Error("No harness data yet. Run `vp run harness setup` first.");
    printInfo();
  } else if (command === "https") {
    if (rest[0] === "off") serveOff();
    else console.log(serveOn());
  } else {
    console.error("Usage: vp run harness <setup|reset|dev|preview|stop|status|info|https> [--background]");
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
