# Paralog agent notes

## Project

Paralog is a single-user, self-hosted Next.js journal. The app uses the App Router and Node runtime API routes. Journal entries are Markdown files on disk; SQLite is an index and settings store, not the source of truth for entry content.

## Domain language

Read [`GLOSSARY.md`](GLOSSARY.md) before changing or naming anything user-facing, and use its terms (**Entry**, **Day**, **Written day**, **Memory**, **Mention**, **Pending**, and so on) in code, UI copy, tests, commits, and issues. Don't drift to the synonyms listed under each term's _Avoid_. Update the glossary when a term is resolved; see [`docs/agents/domain.md`](docs/agents/domain.md) for the rules.

The glossary describes the intended language, which is not always what the code does yet; known gaps are tracked as GitHub issues. Hand-placed files are not a supported way to create **Entries**: an **Import** is (see [`docs/adr/0001-import-instead-of-live-discovery.md`](docs/adr/0001-import-instead-of-live-discovery.md)).

## Product requirements

- The home screen opens on the user's local current date and makes starting or editing that entry immediate.
- Provide a calendar view that marks dates with entries and lets the user select a day to edit.
- For a selected date, show links to entries from the same month/day in previous years.
- The default entry filename format is `YYYY/MM-MMMM/YYYY-MM-DD-dddd.md` (for example, `2026/07-July/2026-07-11-Saturday.md`). Future saves may use the user-configured format; existing files must remain readable.
- Entries are edited as Markdown. The primary editor should render Markdown inline in one Obsidian-like interface, not a split editor/preview layout. Keep a raw Markdown source mode for advanced editing.
- Saving is debounced/automatic after typing pauses, with a manual Save action still available and visible save feedback.
- Allow attaching photos and arbitrary documents. Store uploads below the persistent data directory and insert usable Markdown image/link syntax into the entry.
- Existing dated Markdown writing is brought in with the **Import** command (`mise run import -- <folder> [--dry-run]`, `node import.mjs <folder>` in the Docker image), which copies each file into the **Save format** location. Dated files merely placed in the data directory do not become **Entries**.
- Protect the single-user app with password authentication, Pocket ID (OpenID Connect) sign-in, or both. Credentials are supplied through environment variables and journal/content APIs must not be usable while unauthenticated.
- Provide settings for changing the future save path format and defining a global Markdown template for new entries. A template should be easy to apply to a new entry without overwriting existing content.
- Date selection must update browser history (`?date=YYYY-MM-DD`), and browser Back/Forward must restore the corresponding day, month, and entry.
- Include a user-selectable dark theme based on Dracula and a light theme based on Alucard. Keep editor controls, dropdowns, focus states, and menus on the active palette.
- The layout must be usable on mobile: no broken portal dropdowns, clipped essential controls, or split-pane editor requirement. Preserve Markdown shortcuts/source mode when a rich control is hidden on narrow screens.
- The app is self-hosted for one user and must include a Docker deployment with a persistent `/data` volume for Markdown, SQLite, settings, and uploads.
- The app is an installable PWA. Previously opened entries and calendar data must remain available offline; edits are cached locally first, shown as pending/offline, and synchronized automatically after reconnecting.

## Commands

- Use `mise` for Node.js and npm commands so the project runs with the toolchain pinned in `mise.toml`. Prefer a defined task (`mise run <task>`); for commands without a task, use `mise exec -- <command>` instead of invoking `node`, `npm`, or `npx` directly.
- `mise run install` installs the locked npm dependencies.
- `mise run dev` starts Next.js on `0.0.0.0`.
- `mise run build` is the required verification command after code changes.
- `mise run test` runs the unit tests; `mise run test:e2e` runs the Playwright suite against a dev server (set `PARALOG_E2E_PORT` when port 3000 is taken); `tests/e2e/service-worker.spec.ts` runs the real service worker in the `*-service-worker` projects against the production build on the next port up (`mise run build` first). The service worker's constants must agree with `lib/offline-contract.ts`; `scripts/test-offline-contract.mjs` checks it.
- The **Entry** store can be opened on a temporary data directory in-process: `useDataDir(root)` from `lib/db` (with `closeDatabase`, `dataDir()`, `dbPath()`, `attachmentsDir()`), as `scripts/test-entry-store.mjs` does. Test `saveEntry`, `getEntry` and `entriesForMonth` there rather than adding to the production script.
- `mise run test:production` builds the app the way the Docker image does (without credentials) and checks the production server and the bundled Import command against a data directory with real-world clutter: macOS `._` AppleDouble files, hidden folders, duplicate dates, and hand-placed files that must not appear until imported. Run it after changes to authentication, page rendering, **Import**, or entry storage and indexing; the dev-server e2e suite cannot catch prerendered pages or filesystem surprises.
- `mise run start` serves the production build.
- `mise run browser -- <command>` drives the app in a real browser (see Browser testing).
- `docker compose up --build -d` is the self-hosted deployment path.

## Browser testing

Use [agent-browser](https://github.com/vercel-labs/agent-browser) to drive the app in a real Chrome whenever you change the UI. It is a pinned devDependency, so run it through the task rather than a global install:

```bash
mise run browser -- <command>            # e.g. mise run browser -- snapshot -i -c
mise run browser -- install              # once per machine: download Chrome (--with-deps on Linux)
mise run browser -- skills get core      # version-matched usage guide; read before your first session
```

The examples below are written as bare `agent-browser` for readability; prefix each with `mise run browser --`.

**Never point the browser at a server you did not start.** `mise run test:start` serves `.test-data` on `0.0.0.0:3000` by default, but a `mise run dev` server on the same port serves the real journal in `data/`. Confirm the data directory printed at startup. Use `PARALOG_TEST_PORT` only when port 3000 is unavailable:

```bash
mise run test:start   # prints the port, data directory, and password
mise run test:stop
```

Isolate the browser session per project with `AGENT_BROWSER_SESSION`, and on Linux hosts that block unprivileged user namespaces (Ubuntu 23.10+ AppArmor) pass `--args "--no-sandbox"` on the first `open`:

```bash
export AGENT_BROWSER_SESSION=paralog
agent-browser open http://localhost:3000 --args "--no-sandbox"
agent-browser snapshot -i -c            # interactive, compact; @eN refs
agent-browser fill @e3 paralog          # refs go stale on any page change — re-snapshot
agent-browser press Enter
agent-browser wait --load networkidle
agent-browser click ".cm-live-property-icon"   # CSS selectors work anywhere a ref does
agent-browser eval "document.querySelectorAll('.cm-line').length"
agent-browser screenshot shot.png
agent-browser close
```

- **Check `agent-browser console` and `agent-browser errors` after every UI change.** React invalid-DOM-property warnings, hydration mismatches, and CodeMirror exceptions surface only there — `mise run build` and the `scripts/` tests cannot catch them.
- `agent-browser eval` is the most direct way to assert on Live Preview internals, which the accessibility tree does not expose: computed styles, CodeMirror decoration classes, and element geometry.
- Cover the palette and mobile requirements with `agent-browser set media dark` (and `light`) and `agent-browser set viewport 375 812 2`.
- Prefer `snapshot` and `read` for assertions; take a screenshot when the change is genuinely visual.
- Pass `--json` to anything you parse; human-readable output is not a stable contract.

## Worktree test harness

Each worktree gets its own throwaway `./data` holding a fictional journal (about three years of **Entries** with **Entry properties**, **Mentions**, a **Streak**, same-day-in-earlier-years **Entries**, a **Template**, **Entries** with **Revisions**, a Markdown showcase **Entry**, and an empty **Today**), the password `paralog`, and a server port derived from the worktree path (4200-4899), so several worktrees can run side by side. Run it with `mise run harness -- <command>`:

- `setup` installs dependencies (skipped when `package-lock.json` has not changed since its last install) and seeds; `reset` reseeds (stop the server first). Reset only deletes a `data/` that holds `harness.json`, never a real journal.
- `dev --background` (or `preview --background`) starts the server and returns once it answers; output goes to `data/dev.log` / `data/preview.log`. `preview` builds first and is the one that registers the service worker.
- While it runs, the server is also published over https on the tailnet at `https://<machine>.<tailnet>.ts.net:<port + 10000>` (printed at start; `HARNESS_HTTPS=0` skips it; needs `sudo tailscale set --operator=$USER` once). Use it for the installed PWA and phone testing.
- `stop` ends this worktree's server and removes its https address. `status` and `info` print the URL, password and **Import** sample.
- `mise run import -- .test-data/sample-import --dry-run` tries the **Import** on seeded clutter (hidden files, an undated name, an impossible date, a **Day** that already has an **Entry**).
- A feature isn't done until you can see it in this data: add what it needs to `scripts/harness-seed.ts`.

## Storage invariants

- Use `PARALOG_DATA_DIR` for persistent data. It contains `journal.db`, Markdown entries, and `attachments/`.
- A **Written day** is decided by `ownWordCount` in `lib/own-words.ts`: the body minus **Entry properties** and minus the lines of the **Template** the **Entry** started from. That Template is recorded in `entries.starting_template` on first save (never in the Markdown file) and falls back to the current Template when unrecorded. Use it for every word count that decides "written"; do not add another `split(/\s+/)`.
- Preserve the configurable save-format tokens in `lib/journal.ts` (`YYYY`, `YY`, `MM`, `M`, `MMMM`, `MMM`, `DD`, `D`, `dddd`, `ddd`).
- An **Entry** is a **Day** with a row in the `entries` index; its recorded path is the file that holds it, including **Entries** saved under an earlier **Save format**. Read paths (editor, calendar, save path, insights, content index) must not scan the data directory.
- The data directory is scanned for dated Markdown files only by **Import**, an explicit reindex, or to rebuild the index when it is empty (for example `journal.db` is missing). Do not add a scan to a read path to make hand-placed files appear. The server logs one startup line with the count of dated files that are not in the journal; it never imports them.
- **Import** copies, never moves or edits, files from its source folder, skips hidden files and folders, undated names and any **Day** that already has an **Entry**, and reports every skip. It must write through `saveEntry` so imports are indexed like any save. It is bundled by `scripts/build-import.mjs` (esbuild) so it runs on plain Node in the Docker image; keep the bundle's imports to what the standalone build carries.
- Editing an existing **Entry**'s file directly still syncs into the open **Entry** (clean entries update; unsaved edits are never overwritten).
- Keep path traversal protections for configurable paths and file-serving routes.
- Use `PARALOG_PASSWORD`, `PARALOG_AUTH_SECRET`, and the `PARALOG_OIDC_*` variables (Pocket ID/OpenID Connect sign-in) for authentication configuration; do not hard-code credentials. Pocket ID sign-in admits exactly one provider user ID (`PARALOG_OIDC_SUBJECT`), never a list: Paralog has one owner, not accounts.

## Observability

- Traces go through the OpenTelemetry SDK (`instrumentation.node.ts`) to the ClickStack OTLP/HTTP collector. Configuration is the standard `OTEL_*` environment variables; with no endpoint set the SDK stays off.
- Log through `lib/log.ts`, not `console`. It writes JSON lines to stdout (Docker and the host collector read them) and adds `trace_id`/`span_id` inside a request. SDK log export is off unless `OTEL_LOGS_EXPORTER` is set, because the host collector already ships stdout and exporting both stores every line twice.
- Never hard-code or commit the ingestion key; it lives in OpenBao `prod/observability` (`HYPERDX_INGESTION_KEY`).

## UI conventions

- Keep the URL date query (`?date=YYYY-MM-DD`) in sync with selected entries so browser Back/Forward works.
- Preserve the Markdown-native Live Preview editor, raw Markdown source mode, and reading mode. Live Preview must edit the actual Markdown buffer, render formatting inline, and reveal syntax markers around the active line; do not replace it with a rich-text abstraction.
- Dark mode uses Dracula colors; light mode uses Alucard colors. Keep CodeMirror, its toolbar, selections, and inline decorations on the same palette.
- Test narrow layouts. Mobile must not depend on a portal dropdown or horizontally clipped toolbar; Markdown shortcuts/source mode are valid fallbacks for controls hidden on small screens.
- Autosave should remain debounced and must not save a newly loaded entry merely because the user navigated to it.
- Keep the selected entry synchronized across tabs, browsers, devices, and direct filesystem edits. Apply remote changes automatically only when the local entry is clean; never overwrite an unsaved local edit without an explicit conflict choice.

## Change workflow

1. Read the relevant route, component, and storage code before editing.
2. Make focused changes with `apply_patch`.
3. Run `mise run build`.
4. For UI changes, drive the running app with agent-browser (see Browser testing) and check `agent-browser console` and `agent-browser errors`. Test both light/dark and a mobile-width viewport when possible.
5. Do not commit generated `.next/`, `node_modules/`, or local `data/` contents.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for `itsamenathan/paralog`, using the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The default five-label triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `GLOSSARY.md` plus `docs/adr/`. See `docs/agents/domain.md`.
