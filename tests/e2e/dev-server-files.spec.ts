import { expect, test } from "@playwright/test";

// The data directory sits inside the project folder, which Vite's dev server
// would otherwise hand out file by file to anyone who can reach the port.
test("the dev server never hands out the data directory", async ({ request }) => {
  expect((await request.get("/client/main.tsx")).status(), "the client's own source is served").toBe(200);
  const database = ".test-data/e2e/journal.db";
  for (const address of [`/${database}`, `/${database}?raw`, `/${database}?url`, `/@fs${process.cwd()}/${database}`, "/package.json"]) {
    expect((await request.get(address)).status(), address).toBe(403);
  }
});
