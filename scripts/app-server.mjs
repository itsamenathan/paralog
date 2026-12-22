// Starting and stopping Paralog's server from a script: what the worktree
// harness, the test server and the production test have in common.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
export const vp = path.join(root, "node_modules", "vite-plus", "bin", "vp");
const productionServer = path.join(root, "dist", "server", "main.js");

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// The arguments for node that start the server. "production" serves the build.
export function serverArguments(mode) {
  if (mode !== "production") return [vp, "dev"];
  if (!fs.existsSync(productionServer)) throw new Error("Production build not found. Run `vp build` first.");
  return [productionServer];
}

export function serverEnvironment({ mode, port, host = "0.0.0.0", dataDir, password, authSecret }) {
  return {
    ...process.env,
    NODE_ENV: mode,
    HOSTNAME: host,
    PORT: String(port),
    PARALOG_DATA_DIR: dataDir,
    PARALOG_PASSWORD: password,
    PARALOG_AUTH_SECRET: authSecret,
  };
}

export function isAlive(pid) {
  if (!Number.isInteger(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Whatever else owns the port would answer the readiness check in place of the
// server being started, and get its test traffic.
export function portAvailable(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "0.0.0.0");
  });
}

export async function responds(port) {
  try {
    return (await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(2_000) })).ok;
  } catch {
    return false;
  }
}

// False when the server exits, or has not answered in time.
export async function waitUntilReady({ pid, port, timeout }) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && isAlive(pid)) {
    if (await responds(port)) return isAlive(pid);
    await sleep(250);
  }
  return false;
}

// Signals the server and everything it started. It leads its own process group when spawned detached.
export function kill(pid, signal = "SIGTERM") {
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, signal);
      return;
    } catch { /* Not a group leader, or already gone. */ }
  }
}

// False when it is still running after the server's own time for finishing requests.
export async function stopServer(pid) {
  kill(pid);
  for (let attempt = 0; attempt < 80 && isAlive(pid); attempt += 1) await sleep(100);
  return !isAlive(pid);
}
