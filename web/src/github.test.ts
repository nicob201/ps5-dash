import { test } from "node:test";
import assert from "node:assert/strict";
import type { Prices } from "../../checker/check.ts";
import { loadPrices, loadWatchlist, saveWatchlist, waitForPrice } from "./github.ts";

const A = { id: "UP9000-PPSA03016_00-MSM2DDE000000000", addedAt: "2026-12-07T20:00:00.000Z" };
const B = { id: "UP9000-PPSA03016_00-MARVELSPIDERMAN2", addedAt: "2026-12-07T21:00:00.000Z" };

// A stand-in for GitHub's contents API on the data branch. Like GitHub, it answers 409
// to a write based on an old sha, and wraps base64 content in lines. failReads makes the next reads fail.
function fakeGitHub(files: Record<string, unknown>, { conflicts = 0, failReads = 0 } = {}) {
  let version = 0;
  const store = new Map(Object.entries(files).map(([path, data]) => [path, { data, sha: `v${++version}` }]));
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.split("/contents/")[1] ?? "";
    const file = store.get(path);
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.branch, "data");
      if (body.sha !== file?.sha || conflicts-- > 0) return Response.json({ message: "is at v? but expected" }, { status: 409 });
      store.set(path, { data: JSON.parse(Buffer.from(body.content, "base64").toString("utf8")), sha: `v${++version}` });
      return Response.json({ content: { sha: store.get(path)?.sha } });
    }
    if (failReads-- > 0) return Response.json({ message: "Server Error" }, { status: 502 });
    if (url.searchParams.get("ref") !== "data" || !file) return Response.json({ message: "Not Found" }, { status: 404 });
    const content = Buffer.from(JSON.stringify(file.data)).toString("base64").replace(/.{60}/g, "$&\n");
    return Response.json({ sha: file.sha, content, encoding: "base64" });
  };
  return store;
}

test("loadPrices decodes names written in UTF-8", async () => {
  const name = "Marvel’s Spider-Man 2™ Digital Deluxe Edition";
  fakeGitHub({ "prices.json": { updatedAt: "2026-12-07T22:00:00.000Z", games: { [A.id]: { name } } } });
  assert.equal((await loadPrices(null)).games[A.id]?.name, name);
});

test("saveWatchlist writes the change to the data branch", async () => {
  const github = fakeGitHub({ "watchlist.json": [A] });
  const saved = await saveWatchlist("token", await loadWatchlist(null), (list) => [...list, B], "Add B");
  assert.deepEqual(github.get("watchlist.json")?.data, [A, B]);
  assert.deepEqual(saved, { entries: [A, B], sha: github.get("watchlist.json")?.sha });
});

test("saveWatchlist reloads once after a conflict and keeps the other change", async () => {
  const github = fakeGitHub({ "watchlist.json": [] });
  const stale = await loadWatchlist(null);
  github.set("watchlist.json", { data: [A], sha: "from-another-tab" });

  const saved = await saveWatchlist("token", stale, (list) => [...list, B], "Add B");
  assert.deepEqual(github.get("watchlist.json")?.data, [A, B]);
  assert.deepEqual(saved.entries, [A, B]);
});

test("saveWatchlist gives up after a second conflict", async () => {
  const github = fakeGitHub({ "watchlist.json": [A] }, { conflicts: 2 });
  await assert.rejects(saveWatchlist("token", await loadWatchlist(null), (list) => [...list, B], "Add B"), /409/);
  assert.deepEqual(github.get("watchlist.json")?.data, [A]);
});

test("loadWatchlist rejects a file that is not a list", async () => {
  fakeGitHub({ "watchlist.json": { id: A.id } });
  await assert.rejects(loadWatchlist(null), /list/);
});

test("waitForPrice keeps polling past a failed read until the game has a price", async () => {
  const github = fakeGitHub({ "prices.json": { updatedAt: "2026-12-07T22:00:00.000Z", games: {} } }, { failReads: 1 });
  const seen: Prices[] = [];
  const onPrices = (prices: Prices) => {
    seen.push(prices);
    github.set("prices.json", { data: { updatedAt: "2026-12-07T22:01:00.000Z", games: { [A.id]: { name: "Game" } } }, sha: "v9" });
  };
  assert.equal(await waitForPrice("token", A.id, onPrices, { every: 0 }), true);
  assert.equal(seen.length, 2);
});

test("waitForPrice gives up when the game never gets a price", async () => {
  fakeGitHub({ "prices.json": { updatedAt: "2026-12-07T22:00:00.000Z", games: {} } });
  assert.equal(await waitForPrice("token", A.id, () => {}, { tries: 3, every: 0 }), false);
});
