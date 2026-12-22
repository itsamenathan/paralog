import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { immichWebUrl, photosForDate } from "../../lib/immich.ts";
import { photoLocationLabel } from "../../lib/photo-location.ts";
import { daySearch, immichSearchUrl, photoLocationSearch } from "../../lib/immich-search.ts";

const ASSET = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const OTHER = "3fa85f64-5717-4562-b3fc-2c963f66afa7";

function withImmich(items, run) {
  return async () => {
    const saved = { fetch: globalThis.fetch, url: process.env.IMMICH_API_URL, key: process.env.IMMICH_API_KEY };
    process.env.IMMICH_API_URL = "http://immich-server:2283";
    process.env.IMMICH_API_KEY = "test-key";
    const requests = [];
    globalThis.fetch = async (url, init) => {
      requests.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ assets: { items, nextPage: null } }), { headers: { "content-type": "application/json" } });
    };
    try {
      await run(requests);
    } finally {
      globalThis.fetch = saved.fetch;
      process.env.IMMICH_API_URL = saved.url;
      process.env.IMMICH_API_KEY = saved.key;
      if (saved.url === undefined) delete process.env.IMMICH_API_URL;
      if (saved.key === undefined) delete process.env.IMMICH_API_KEY;
    }
  };
}

test("day photos carry their photo location without coordinates", withImmich([
  {
    id: ASSET,
    localDateTime: "2025-07-11T18:30:00.000Z",
    exifInfo: { city: "Portland", state: "Oregon", country: "United States of America", latitude: 45.52, longitude: -122.67 },
  },
  { id: OTHER, localDateTime: "2025-07-11T19:00:00.000Z", exifInfo: { city: null, state: null, country: null, latitude: null, longitude: null } },
], async (requests) => {
  const { photos } = await photosForDate("2025-07-11");
  assert.equal(requests[0].body.withExif, true);
  assert.deepEqual(photos[0].location, { city: "Portland", state: "Oregon", country: "United States of America" });
  assert.equal(photos[1].location, undefined);
  assert.doesNotMatch(JSON.stringify(photos), /45\.52|122\.67|latitude|longitude/);
}));

test("photo location labels name the city with its state, or its country when there is no state", () => {
  assert.equal(photoLocationLabel({ city: "Portland", state: "Oregon", country: "United States of America" }), "Portland, Oregon");
  assert.equal(photoLocationLabel({ city: "Kyoto", country: "Japan" }), "Kyoto, Japan");
  assert.equal(photoLocationLabel({ city: "Reykjavik" }), "Reykjavik");
});

test("photo location labels without a city show whatever parts are known", () => {
  assert.equal(photoLocationLabel({ state: "Oregon", country: "United States of America" }), "Oregon, United States of America");
  assert.equal(photoLocationLabel({ country: "Japan" }), "Japan");
  assert.equal(photoLocationLabel({}), null);
  assert.equal(photoLocationLabel(undefined), null);
});

function inTimezone(zone, run) {
  return () => {
    const saved = process.env.TZ;
    process.env.TZ = zone;
    try {
      run();
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  };
}

const searchQuery = (url) => JSON.parse(new URL(url).searchParams.get("query"));

test("a day search covers midnight to midnight in the browser's timezone", inTimezone("America/New_York", () => {
  const url = immichSearchUrl("https://photos.example.com", new URLSearchParams(daySearch("2025-07-11")));
  assert.equal(new URL(url).origin + new URL(url).pathname, "https://photos.example.com/search");
  assert.deepEqual(searchQuery(url), { takenAfter: "2025-07-11T04:00:00.000Z", takenBefore: "2025-07-12T04:00:00.000Z" });
}));

test("a day search spans the real length of a daylight-saving change day", inTimezone("America/New_York", () => {
  assert.deepEqual(daySearch("2025-03-09"), { takenAfter: "2025-03-09T05:00:00.000Z", takenBefore: "2025-03-10T04:00:00.000Z" });
}));

test("a photo location search uses whichever place parts are known", () => {
  assert.deepEqual(searchQuery(immichSearchUrl("https://photos.example.com", new URLSearchParams(photoLocationSearch({ city: "Portland", state: "Oregon", country: "United States of America" })))),
    { city: "Portland", state: "Oregon", country: "United States of America" });
  assert.deepEqual(searchQuery(immichSearchUrl("https://photos.example.com", new URLSearchParams(photoLocationSearch({ country: "Japan" })))), { country: "Japan" });
});

test("searches with nothing usable are refused", () => {
  assert.equal(immichSearchUrl("https://photos.example.com", new URLSearchParams()), null);
  assert.equal(immichSearchUrl("https://photos.example.com", new URLSearchParams({ takenAfter: "not a time", takenBefore: "2025-07-12T04:00:00.000Z" })), null);
  assert.equal(immichSearchUrl("https://photos.example.com", new URLSearchParams({ isFavorite: "true" })), null);
});

test("Immich links use the public URL, falling back to the API URL without /api", () => {
  assert.equal(immichWebUrl({ IMMICH_PUBLIC_URL: "https://photos.example.com/", IMMICH_API_URL: "http://immich-server:2283/api" }), "https://photos.example.com");
  assert.equal(immichWebUrl({ IMMICH_API_URL: "https://photos.example.com/api" }), "https://photos.example.com");
  assert.equal(immichWebUrl({ IMMICH_API_URL: "https://example.com/immich/api/" }), "https://example.com/immich");
  assert.equal(immichWebUrl({}), null);
  assert.equal(immichWebUrl({ IMMICH_PUBLIC_URL: "javascript:alert(1)" }), null);
});
