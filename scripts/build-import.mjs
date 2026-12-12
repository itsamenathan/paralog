// Bundles the Import command (scripts/import-entries.ts and the journal code it
// uses) into one file that runs on plain Node. The Docker image ships a Next.js
// standalone build without the TypeScript sources, so the command is built next
// to it: `node scripts/build-import.mjs <outfile>`.
import { build } from "esbuild";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

// Bundles TypeScript that uses the "@/" aliases into one file Node can run. The
// in-process tests of the Entry store build their entry the same way, from
// `stdin`, and write the bundle inside the repository so the external packages
// below still resolve from its node_modules.
export async function bundleForNode({ outfile, ...entry }) {
  await build({
    absWorkingDir: root,
    ...entry,
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    // Native or worker-spawning packages stay external, as in next.config.ts; the
    // standalone build already carries them.
    external: ["better-sqlite3", "pino"],
    // Bundled CommonJS dependencies still call require().
    banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
    logLevel: "warning",
  });
}

export function buildImport(outfile) {
  return bundleForNode({ entryPoints: ["scripts/import-entries.ts"], outfile });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const outfile = process.argv[2];
  if (!outfile) {
    process.stderr.write("Usage: node scripts/build-import.mjs <outfile>\n");
    process.exit(2);
  }
  await buildImport(path.resolve(outfile));
}
