import { execFileSync } from "node:child_process";
import type { NextConfig } from "next";

// Docker builds pass these as build arguments; elsewhere fall back to the local checkout.
function git(...args: string[]) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}
const buildSha = process.env.PARALOG_BUILD_SHA || git("rev-parse", "HEAD");
const buildDate = process.env.PARALOG_BUILD_DATE || git("show", "-s", "--format=%cs", "HEAD");

const allowedDevOrigins = process.env.PARALOG_ALLOWED_DEV_ORIGINS
  ?.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "pino", "web-push"],
  outputFileTracingIncludes: {
    "/*": ["./drizzle/**/*"],
  },
  allowedDevOrigins,
  env: { NEXT_PUBLIC_BUILD_SHA: buildSha, NEXT_PUBLIC_BUILD_DATE: buildDate },
};

export default nextConfig;
