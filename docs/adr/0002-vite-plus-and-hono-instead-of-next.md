# Run on Vite+ and a small Hono server, not Next.js

Paralog used Next.js for four pages and about thirty API routes, and none of what sets Next apart: no static pages, no data fetching in components, no edge runtime. We moved to Vite+ (`vp`) so one toolchain installs, builds, checks, tests and runs the app, the same one our other self-hosted app uses.

## Decisions

- The client is a React app built by Vite. The server is Hono on Node, and mounts the existing `app/**/route.ts` files unchanged in shape.
- The server writes a page's data into the HTML. The client draws the page, so the first paint waits for JavaScript, but the service worker's copy of a page still opens offline by itself.
- Built files keep the `/_next/static` path, so service workers installed before the move cache them.
- pnpm replaces npm and `vp` replaces mise. Unit tests run on Vitest.

## Considered options

- **vinext, which offers Next's API on Vite.** Almost no code to change, but it is young, and in a trial it dropped the `Content-Length` of Attachments, which the service worker needs to keep them offline.
- **Stay on Next.js and take only the package manager and test runner.** Least risk, but two toolchains, and `vp dev` and `vp build` would not run the app.
