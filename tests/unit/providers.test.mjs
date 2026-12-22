import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { createProviderRegistry, dayProviders } from "../../lib/day-providers.ts";
import { createGithubProvider } from "../../lib/github.ts";
import { shiftDate } from "../../lib/iso-date.ts";
import { PROVIDER_WIDGET_IDS } from "../../lib/widget-layout.ts";

const CONTEXT = { utcOffsetMinutes: 0, nextUtcOffsetMinutes: 0 };

// A fake adapter: it is configured or not, and reports a canned Activity or fails.
function fakeProvider(id, { configured = true, activity, fail } = {}) {
  const calls = [];
  return {
    calls,
    id,
    configured: () => configured,
    activityForDate: async (date, context) => {
      calls.push({ date, context });
      if (fail) throw new Error(fail);
      return activity ?? { provider: id, source: id, title: `${id} title`, kind: "summary", total: 0, totalLabel: "0", itemUnit: { singular: "x", plural: "xs" }, items: [] };
    },
  };
}

test("a registry reports the Activity of each configured Provider and skips the rest", async () => {
  const registry = createProviderRegistry([]);
  const first = fakeProvider("first");
  const off = fakeProvider("off", { configured: false });
  registry.register(first);
  registry.register(off);
  const { activities, unavailable } = await registry.activitiesForDate("2026-07-11", CONTEXT);
  assert.deepEqual(activities.map((activity) => activity.provider), ["first"]);
  assert.deepEqual(unavailable, []);
  assert.equal(off.calls.length, 0);
});

test("only requested Providers run, once each, even with duplicate or unknown ids", async () => {
  const photos = fakeProvider("immich");
  const work = fakeProvider("github");
  const registry = createProviderRegistry([photos, work]);
  const run = (ids) => registry.activitiesForDate("2026-07-11", CONTEXT, ids);
  await run(["github", "github", "unknown"]);
  assert.equal(photos.calls.length, 0);
  assert.equal(work.calls.length, 1);
  await run(["immich"]);
  assert.equal(photos.calls.length, 1);
  assert.equal(work.calls.length, 1);
  assert.deepEqual(await run([]), { activities: [], unavailable: [] });
});

test("a registry passes the Day and its timezone offsets to the Provider", async () => {
  const registry = createProviderRegistry([]);
  const provider = fakeProvider("first");
  registry.register(provider);
  await registry.activitiesForDate("2026-03-08", { utcOffsetMinutes: 300, nextUtcOffsetMinutes: 240 });
  assert.deepEqual(provider.calls, [{ date: "2026-03-08", context: { utcOffsetMinutes: 300, nextUtcOffsetMinutes: 240 } }]);
});

test("a Provider that fails is reported as unavailable without hiding the others", async () => {
  const registry = createProviderRegistry([]);
  registry.register(fakeProvider("broken", { fail: "down" }));
  registry.register(fakeProvider("fine"));
  const { activities, unavailable } = await registry.activitiesForDate("2026-07-11", CONTEXT);
  assert.deepEqual(activities.map((activity) => activity.provider), ["fine"]);
  assert.deepEqual(unavailable, ["broken"]);
});

test("Activities keep the order the Providers were registered in", async () => {
  const registry = createProviderRegistry([fakeProvider("b"), fakeProvider("a")]);
  const { activities } = await registry.activitiesForDate("2026-07-11", CONTEXT);
  assert.deepEqual(activities.map((activity) => activity.provider), ["b", "a"]);
});

test("a photos Activity from a fake adapter comes back unchanged", async () => {
  const photos = { provider: "fake", source: "Fake", title: "Photos from this day", kind: "photos", total: 1, photos: [{ id: "p1", width: 10, height: 20, capturedAt: "2026-07-11T10:00:00.000Z", location: { city: "Kyoto" } }] };
  const registry = createProviderRegistry([fakeProvider("fake", { activity: photos })]);
  const { activities } = await registry.activitiesForDate("2026-07-11", CONTEXT);
  assert.deepEqual(activities, [photos]);
});

test("registering the same Provider id twice is refused, and a registration can be withdrawn", async () => {
  const registry = createProviderRegistry([]);
  const unregister = registry.register(fakeProvider("once"));
  assert.throws(() => registry.register(fakeProvider("once")), /already registered/);
  unregister();
  assert.deepEqual((await registry.activitiesForDate("2026-07-11", CONTEXT)).activities, []);
  registry.register(fakeProvider("once"));
});

test("shiftDate moves a real calendar date and rejects anything else", () => {
  assert.equal(shiftDate("2026-07-11", 1), "2026-07-12");
  assert.equal(shiftDate("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDate("2028-03-01", -1), "2028-02-29");
  assert.equal(shiftDate("2026-07-11", 0), "2026-07-11");
  assert.equal(shiftDate("2026-02-29", 0), null);
  assert.equal(shiftDate("2026-7-11", 1), null);
  assert.equal(shiftDate("not a date", 1), null);
});

function githubResponse(contributions) {
  return new Response(JSON.stringify({ data: { viewer: { contributionsCollection: contributions } } }), { headers: { "content-type": "application/json" } });
}

function githubProvider(respond, token = "gh-token") {
  const requests = [];
  const provider = createGithubProvider({
    token: () => token,
    fetch: async (url, init) => {
      requests.push({ url: String(url), init, body: JSON.parse(init.body) });
      return respond();
    },
  });
  return { provider, requests };
}

test("the GitHub Provider is configured only when it has a token", () => {
  assert.equal(createGithubProvider({ token: () => "t", fetch: async () => { throw new Error("unused"); } }).configured(), true);
  assert.equal(createGithubProvider({ token: () => null, fetch: async () => { throw new Error("unused"); } }).configured(), false);
});

test("the GitHub Provider summarizes a Day's commits by repository", async () => {
  const { provider, requests } = githubProvider(() => githubResponse({
    totalCommitContributions: 9,
    commitContributionsByRepository: [
      { contributions: { totalCount: 1 }, repository: { nameWithOwner: "me/small", url: "https://github.com/me/small" } },
      { contributions: { totalCount: 5 }, repository: { nameWithOwner: "me/big", url: "https://github.com/me/big" } },
      { contributions: { totalCount: 0 }, repository: { nameWithOwner: "me/idle", url: "https://github.com/me/idle" } },
    ],
  }));
  const activity = await provider.activityForDate("2026-07-11", { utcOffsetMinutes: 420, nextUtcOffsetMinutes: 420 });
  assert.deepEqual(activity, {
    provider: "github",
    source: "GitHub",
    title: "Commits on this day",
    kind: "summary",
    total: 9,
    totalLabel: "9 commits",
    itemUnit: { singular: "commit", plural: "commits" },
    items: [
      { id: "me/big", label: "me/big", count: 5, url: "https://github.com/me/big" },
      { id: "me/small", label: "me/small", count: 1, url: "https://github.com/me/small" },
      { id: "private-or-other", label: "Private or other repositories", count: 3 },
    ],
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].init.headers.Authorization, "Bearer gh-token");
});

test("the GitHub Provider asks for the Day from local midnight to the next local midnight", async () => {
  const { provider, requests } = githubProvider(() => githubResponse({ totalCommitContributions: 0, commitContributionsByRepository: [] }));
  // Daylight saving begins on 2026-03-08, so the next midnight is one hour earlier in UTC.
  await provider.activityForDate("2026-03-08", { utcOffsetMinutes: 300, nextUtcOffsetMinutes: 240 });
  assert.deepEqual(requests[0].body.variables, { from: "2026-03-08T05:00:00.000Z", to: "2026-03-09T04:00:00.000Z" });
});

test("the GitHub Provider says one commit in the singular and reports nothing for an empty Day", async () => {
  const one = githubProvider(() => githubResponse({ totalCommitContributions: 1, commitContributionsByRepository: [] }));
  const activity = await one.provider.activityForDate("2026-07-11", CONTEXT);
  assert.equal(activity.totalLabel, "1 commit");
  assert.deepEqual(activity.items, [{ id: "private-or-other", label: "Private or other repositories", count: 1 }]);
  const none = githubProvider(() => githubResponse({ totalCommitContributions: 0, commitContributionsByRepository: [] }));
  const empty = await none.provider.activityForDate("2026-07-11", CONTEXT);
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.items, []);
});

test("the GitHub Provider rejects a failed request, an error response, and a bad date", async () => {
  const failed = githubProvider(() => new Response("nope", { status: 502 }));
  await assert.rejects(failed.provider.activityForDate("2026-07-11", CONTEXT), /status 502/);
  const errors = githubProvider(() => new Response(JSON.stringify({ errors: [{ message: "bad credentials" }] })));
  await assert.rejects(errors.provider.activityForDate("2026-07-11", CONTEXT), /invalid contribution response/);
  const badDate = githubProvider(() => githubResponse({}));
  await assert.rejects(badDate.provider.activityForDate("2026-02-30", CONTEXT), /valid date/);
  assert.equal(badDate.requests.length, 0);
});

test("the GitHub Provider refuses to run without a token", async () => {
  const { provider, requests } = githubProvider(() => githubResponse({}), null);
  await assert.rejects(provider.activityForDate("2026-07-11", CONTEXT), /not configured/);
  assert.equal(requests.length, 0);
});

test("every Provider has a Widget that asks for its Activity, and every such Widget a Provider", () => {
  assert.deepEqual(dayProviders.ids().sort(), [...PROVIDER_WIDGET_IDS].sort());
});
