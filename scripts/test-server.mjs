import "./pinned-node.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { isAlive, kill, portAvailable, readJson, responds, serverArguments, serverEnvironment, stopServer, waitUntilReady } from "./app-server.mjs";

const root = path.resolve(import.meta.dirname, "..");
const statePath = path.join(root, ".paralog-test-server.json");
const outputPath = path.join(root, ".paralog-test-server.log");
const errorPath = path.join(root, ".paralog-test-server.error.log");
const command = process.argv[2];

const readState = () => readJson(statePath);

async function start() {
  const current = readState();
  if (current && isAlive(current.pid)) {
    console.log(`Paralog test server is already running at http://localhost:${current.port}`);
    console.log(current.defaultPassword ? "Password: paralog" : "Password: configured via PARALOG_TEST_PASSWORD");
    return;
  }
  if (current) fs.rmSync(statePath, { force: true });

  const port = Number.parseInt(process.env.PARALOG_TEST_PORT || "3000", 10);
  const defaultPassword = !process.env.PARALOG_TEST_PASSWORD;
  const password = process.env.PARALOG_TEST_PASSWORD || "paralog";
  const dataDir = path.resolve(process.env.PARALOG_TEST_DATA_DIR || path.join(root, ".test-data"));
  const args = serverArguments("production");
  if (!await portAvailable(port)) {
    throw new Error(`Port ${port} is already in use, so the test server cannot serve ${dataDir}. Stop whatever owns the port, or set PARALOG_TEST_PORT to a free one.`);
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const output = fs.openSync(outputPath, "a");
  const error = fs.openSync(errorPath, "a");
  const child = spawn(process.execPath, args, {
    cwd: root,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", output, error],
    env: serverEnvironment({
      mode: "production",
      port,
      dataDir,
      password,
      authSecret: process.env.PARALOG_TEST_AUTH_SECRET || "paralog-local-test-secret-not-for-production",
    }),
  });
  child.unref();
  fs.closeSync(output);
  fs.closeSync(error);
  fs.writeFileSync(statePath, JSON.stringify({ pid: child.pid, port, defaultPassword, startedAt: new Date().toISOString() }, null, 2));

  if (await waitUntilReady({ pid: child.pid, port, timeout: 30_000 })) {
    console.log(`Paralog test server is running at http://localhost:${port}`);
    console.log(`Data directory: ${dataDir}`);
    console.log(`Password: ${password}`);
    return;
  }

  // A server that is slow rather than dead would otherwise keep the port with nothing left to stop it.
  kill(child.pid);
  fs.rmSync(statePath, { force: true });
  throw new Error(`Test server failed to start. See ${errorPath}`);
}

async function stop() {
  const state = readState();
  if (!state || !isAlive(state.pid)) {
    fs.rmSync(statePath, { force: true });
    console.log("Paralog test server is not running.");
    return;
  }

  if (!await stopServer(state.pid)) throw new Error(`The test server is still running: ${state.pid}`);
  fs.rmSync(statePath, { force: true });
  console.log("Paralog test server stopped.");
}

async function status() {
  const state = readState();
  if (!state || !isAlive(state.pid)) {
    console.log("Paralog test server is not running.");
    process.exitCode = 1;
    return;
  }
  const ready = await responds(state.port);
  console.log(`Paralog test server: ${ready ? "ready" : "starting"}`);
  console.log(`URL: http://localhost:${state.port}`);
  console.log(state.defaultPassword ? "Password: paralog" : "Password: configured via PARALOG_TEST_PASSWORD");
}

// `production` serves the build instead of the dev server, for tests that need
// the real service worker: the app only registers it when built for production.
async function serve(mode = "development") {
  const testRoot = path.join(root, ".test-data");
  const dataDir = path.resolve(process.env.PARALOG_TEST_DATA_DIR || path.join(testRoot, "e2e"));
  const relative = path.relative(testRoot, dataDir);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`E2E data directory must be a child of ${testRoot}`);
  }
  if (process.env.PARALOG_TEST_RESET === "1") fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const port = Number.parseInt(process.env.PARALOG_TEST_PORT || "3000", 10);
  // Vite+ allows one dev server per folder unless told otherwise; this one has its own port and
  // data, so it can run beside the worktree harness.
  const args = [...serverArguments(mode), ...(mode === "development" ? ["--bypass-lock"] : [])];
  const child = spawn(process.execPath, args, {
    cwd: root,
    windowsHide: true,
    stdio: "inherit",
    env: serverEnvironment({
      mode,
      port,
      dataDir,
      password: process.env.PARALOG_TEST_PASSWORD || "paralog",
      authSecret: process.env.PARALOG_TEST_AUTH_SECRET || "paralog-e2e-secret-not-for-production",
    }),
  });
  const stop = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
  child.once("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exitCode = code ?? 0;
  });
}

if (command === "start") await start();
else if (command === "stop") await stop();
else if (command === "status") await status();
else if (command === "serve") await serve();
else if (command === "serve-production") await serve("production");
else {
  console.error("Usage: node scripts/test-server.mjs <start|status|stop|serve|serve-production>");
  process.exitCode = 1;
}
