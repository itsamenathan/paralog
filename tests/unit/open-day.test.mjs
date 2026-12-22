import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { createOpenDay } from "../../lib/open-day.ts";
import { OFFLINE_RESPONSE_HEADER } from "../../lib/offline-contract.ts";

const settle = () => new Promise((resolve) => { setImmediate(resolve); });

// An open Day over a fake address bar, clock, calendar and Entry session.
function setup({ url = null, now = new Date(2026, 6, 11, 9) } = {}) {
  const context = {
    now,
    address: [url],
    timers: [],
    opened: [],
    // Calendar questions waiting for an answer, by month.
    asked: [],
  };
  const session = {
    getState: () => ({ date: context.opened.at(-1) }),
    open: async (date) => { context.opened.push(date); },
    cache: {
      calendar: (month) => ({ [`${month}-01`]: 1 }),
      rememberCalendar: (_month, entries) => Object.fromEntries(entries.map((entry) => [entry.date, entry.words])),
    },
  };
  context.day = createOpenDay({
    session,
    address: {
      date: () => context.address.at(-1),
      push: (date) => context.address.push(date),
      replace: (date) => context.address.splice(-1, 1, date),
    },
    fetch: (path) => new Promise((resolve) => {
      context.asked.push({ month: path.split("month=")[1], answer: async (words, headers) => { resolve(Response.json({ entries: words }, { headers })); await settle(); } });
    }),
    clock: { setTimeout: (callback, ms) => { context.timers.push({ callback, ms }); return callback; }, clearTimeout: (handle) => { context.timers = context.timers.filter((timer) => timer.callback !== handle); } },
    now: () => context.now,
  });
  context.day.start();
  return context;
}

test("starts on Today, or on the Day in the address", () => {
  const plain = setup();
  assert.deepEqual(plain.opened, ["2026-07-11"]);
  assert.deepEqual(plain.address, ["2026-07-11"]);
  const linked = setup({ url: "2025-12-24" });
  assert.deepEqual(linked.opened, ["2025-12-24"]);
  assert.equal(linked.day.getState().month, "2025-12");
  assert.deepEqual(linked.asked.map(({ month }) => month), ["2025-12"], "one month is asked for");
  for (const url of ["2026-02-31", "yesterday", ""]) assert.deepEqual(setup({ url }).address, ["2026-07-11"], url);
});

test("choosing a Day adds one step to go Back to, and choosing the open Day adds none", () => {
  const { day, address, opened } = setup();
  day.choose("2026-06-30");
  day.choose("2026-06-30");
  assert.deepEqual(address, ["2026-07-11", "2026-06-30"]);
  assert.equal(day.getState().month, "2026-06");
  address.pop();
  day.addressChanged();
  assert.equal(opened.at(-1), "2026-07-11");
  assert.equal(day.getState().month, "2026-07");
});

test("Today moves on at midnight without leaving the open Day", () => {
  const context = setup({ now: new Date(2026, 6, 31, 23, 30) });
  assert.equal(context.timers.length, 1);
  assert.equal(context.timers[0].ms, 30 * 60 * 1000);
  context.now = new Date(2026, 7, 1);
  context.timers[0].callback();
  assert.equal(context.day.getState().today, "2026-08-01");
  assert.deepEqual(context.opened, ["2026-07-31"]);
  // A sleeping device misses midnight; showing the page catches up.
  context.now = new Date(2026, 7, 3, 8);
  context.day.pageShown();
  assert.equal(context.day.getState().today, "2026-08-03");
  assert.equal(context.timers.length, 1);
});

test("a slow answer for one month does not replace the marks of the month opened after it", async () => {
  const { day, asked } = setup();
  day.showMonth("2026-06");
  assert.deepEqual(day.getState().dayWords, { "2026-06-01": 1 }, "the device's copy shows at once");
  await asked[1].answer([{ date: "2026-06-05", words: 50 }]);
  await asked[0].answer([{ date: "2026-07-05", words: 70 }]);
  assert.deepEqual(day.getState().dayWords, { "2026-06-05": 50 });
});

test("words saved while the calendar is being read are not taken back by the older answer", async () => {
  const { day, asked } = setup();
  day.recordWords("2026-07-11", 12);
  await asked[0].answer([{ date: "2026-07-11", words: 3 }]);
  assert.equal(day.getState().dayWords["2026-07-11"], 12);
});

test("a change made anywhere reads the calendar again; an offline copy changes nothing", async () => {
  const { day, asked } = setup();
  await asked[0].answer([{ date: "2026-07-02", words: 5 }]);
  day.journalChanged();
  assert.equal(day.getState().changes, 1);
  await asked[1].answer([{ date: "2026-07-02", words: 9 }]);
  assert.deepEqual(day.getState().dayWords, { "2026-07-02": 9 });
  day.journalChanged();
  await asked[2].answer([{ date: "2026-07-02", words: 1 }], { [OFFLINE_RESPONSE_HEADER]: "1" });
  assert.deepEqual(day.getState().dayWords, { "2026-07-02": 9 });
});
