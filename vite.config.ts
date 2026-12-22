import { getRequestListener } from "@hono/node-server";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { defineConfig, lazyPlugins, type Plugin } from "vite-plus";

const root = import.meta.dirname;

// Docker builds pass the build identity as build arguments; elsewhere it comes from the local checkout.
function git(...args: string[]) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}
const buildSha = process.env.PARALOG_BUILD_SHA || git("rev-parse", "HEAD");
const buildDate = process.env.PARALOG_BUILD_DATE || git("show", "-s", "--format=%cs", "HEAD");

// Extra host names the dev server answers to, such as a proxy's; Next.js wrote wildcards as "*.example.com".
const allowedHosts = (process.env.PARALOG_ALLOWED_DEV_ORIGINS ?? "").split(",").map((host) => host.trim().replace(/^\*\./, ".")).filter(Boolean);

// better-sqlite3 is built for the pinned Node; under another one it fails with a message about module versions.
function pinnedNode(): Plugin {
  return {
    name: "paralog-pinned-node",
    config() {
      const pinned = readFileSync(path.join(root, ".node-version"), "utf8").trim();
      if (process.versions.node.split(".")[0] === pinned.split(".")[0]) return;
      throw new Error(`Paralog runs on Node ${pinned}, but this is ${process.version}. Run \`vp env on\` once to let vp pick the right one, or prefix the command: vp env exec --node ${pinned} vp ...`);
    },
  };
}

// Runs the journal's server inside `vp dev`, so one command serves the whole app and server code reloads too.
function devServer(): Plugin {
  type ServerModule = typeof import("./server/dev");
  return {
    name: "paralog-dev-server",
    apply: "serve",
    configureServer(server) {
      if (process.env.VITEST) return;
      let started = false;
      const listeners = new WeakMap<ServerModule, ReturnType<typeof getRequestListener>>();
      // Returned, so it runs after Vite's own middleware has had its chance to answer.
      return () => {
        server.middlewares.use(async (request, response, next) => {
          try {
            request.url = request.originalUrl;
            const module = await server.ssrLoadModule("/server/dev.ts") as ServerModule;
            if (!started) {
              module.start();
              started = true;
            }
            let listener = listeners.get(module);
            if (!listener) {
              const app = module.createApp((pathname) => server.transformIndexHtml(pathname, readFileSync(path.join(root, "index.html"), "utf8")));
              listener = getRequestListener(app.fetch);
              listeners.set(module, listener);
            }
            await listener(request, response);
          } catch (error) {
            next(error);
          }
        });
      };
    },
  };
}

// Writes a .gz beside each built script and stylesheet, which the production server sends to browsers that accept it.
function precompress(): Plugin {
  return {
    name: "paralog-precompress",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    writeBundle(options, bundle) {
      for (const name of Object.keys(bundle)) {
        if (!/\.(js|css)$/.test(name)) continue;
        const file = path.join(options.dir!, name);
        writeFileSync(`${file}.gz`, gzipSync(readFileSync(file), { level: 9 }));
      }
    },
  };
}

// Tells the service worker which files to store for offline use: every script and
// stylesheet the client build produced, which runs before the worker's.
function listAppFiles(): Plugin[] {
  const files: string[] = [];
  return [{
    name: "paralog-collect-app-files",
    apply: "build",
    sharedDuringBuild: true,
    applyToEnvironment: (environment) => environment.name === "client",
    writeBundle(_options, bundle) {
      files.push(...Object.keys(bundle).filter((name) => name.startsWith("_next/")).map((name) => `/${name}`).sort());
    },
  }, {
    name: "paralog-list-app-files",
    apply: "build",
    sharedDuringBuild: true,
    applyToEnvironment: (environment) => environment.name === "worker",
    renderChunk(code) {
      if (files.length === 0) throw new Error("The service worker was built before the client, so it has no files to store.");
      return { code: code.replace("PARALOG_APP_FILES", JSON.stringify(files)), map: null };
    },
  }];
}

export default defineConfig({
  appType: "custom",
  resolve: { alias: { "@": root } },
  define: {
    "process.env.PARALOG_BUILD_SHA": JSON.stringify(buildSha),
    "process.env.PARALOG_BUILD_DATE": JSON.stringify(buildDate),
  },
  plugins: lazyPlugins(() => [pinnedNode(), react(), devServer(), precompress(), listAppFiles()]),
  server: {
    host: "0.0.0.0",
    port: Number(process.env.PORT || 3000),
    strictPort: true,
    allowedHosts: [".ts.net", ...allowedHosts],
    // Vite also hands out files from the project folder, to anyone who can reach this port. Only what the
    // client is built from: the data directory is usually in here too, and it holds the whole journal.
    fs: { allow: ["app", "client", "components", "lib", "styles", "node_modules"].map((folder) => path.join(root, folder)) },
    // The journal's own files change on every save.
    watch: { ignored: ["**/data/**", "**/.test-data/**", "**/dist/**", "**/test-results/**"] },
  },
  // `vp build` builds the client and then its service worker into dist/client, and the server and the Import command
  // into dist/server.
  builder: {},
  environments: {
    client: {
      build: {
        outDir: "dist/client",
        // Installed service workers keep what is served under /_next/ for offline use (worker/serve-offline.ts), a path from when
        // Paralog ran on Next.js. Renaming it would leave those devices without the app's scripts offline.
        assetsDir: "_next/static",
      },
    },
    worker: {
      consumer: "client",
      build: {
        outDir: "dist/client",
        emptyOutDir: false,
        copyPublicDir: false,
        rollupOptions: { input: { sw: "worker/main.ts" }, output: { format: "iife", entryFileNames: "sw.js" } },
      },
    },
    ssr: {
      build: {
        outDir: "dist/server",
        target: "node26",
        copyPublicDir: false,
        rollupOptions: { input: { main: "server/main.ts", import: "scripts/import-entries.ts" } },
      },
    },
  },
  test: {
    include: ["tests/unit/**/*.test.mjs"],
    environment: "node",
  },
  // The code predates a formatter; formatting it is a change of its own.
  check: { fmt: false },
  lint: {
    ignorePatterns: ["dist/**", "design-options/**"],
    plugins: ["react", "typescript", "oxc"],
    rules: {
      "react/rules-of-hooks": "error",
      // These ask for existing components and helpers to be restructured, not for a bug to be fixed.
      "react/purity": "off",
      "react/refs": "off",
      "react/set-state-in-effect": "off",
      "react-hooks/exhaustive-deps": "off",
      "typescript/no-base-to-string": "off",
      "typescript/no-misused-spread": "off",
      "typescript/require-array-sort-compare": "off",
      "typescript/unbound-method": "off",
    },
    overrides: [
      // node:test's test() returns a promise nobody waits for, and the .mjs tests are not typed.
      { files: ["scripts/**/*.mjs", "tests/unit/**"], rules: { "typescript/no-floating-promises": "off", "typescript/await-thenable": "off" } },
    ],
    options: { typeAware: true, typeCheck: true, denyWarnings: true },
  },
});
