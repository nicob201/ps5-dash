import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkAll, formatMessage, readWatchlist, type Prices } from "./check.ts";

const page = (name: string) => readFileSync(new URL(`fixtures/${name}.html`, import.meta.url), "utf8");

const DELUXE = "UP9000-PPSA03016_00-MSM2DDE000000000"; // on sale: 7999 → 3999 until 1797926340000
const BASE = "UP9000-PPSA03016_00-MARVELSPIDERMAN2"; // full price: 6999
const MISSING = "UP9000-PPSA99999_00-NOTONTHESTORE000";
const DELUXE_OFFER = "3999:1797926340000";
const DELUXE_MESSAGE =
  "🔥 Marvel’s Spider-Man 2 Digital Deluxe Edition: US$39.99 (was US$79.99, -50%) until 22/12 04:59 " +
  "https://store.playstation.com/en-us/product/UP9000-PPSA03016_00-MSM2DDE000000000\n" +
  "Add or remove games: https://nicob201.github.io/ps5-dash/";
const NOW = new Date("2026-12-07T12:00:00.000Z");
const EMPTY: Prices = { updatedAt: "1970-01-01T00:00:00.000Z", games: {} };

const pages: Record<string, string> = { [DELUXE]: page("discounted"), [BASE]: page("full-price-in-catalog") };

async function run(ids: string[], previous: Prices, { failSend = false } = {}) {
  const sent: string[] = [];
  const previews: string[] = [];
  const result = await checkAll(ids, previous, {
    fetchPage: async (id) => {
      const html = pages[id];
      if (!html) throw new Error("HTTP 404");
      return html;
    },
    send: async (text, previewUrl) => {
      if (failSend) throw new Error("Telegram down");
      sent.push(text);
      previews.push(previewUrl);
    },
    now: NOW,
  });
  return { ...result, sent, previews };
}

test("readWatchlist keeps each valid product id once", () => {
  const list = [{ id: DELUXE, addedAt: "2026-12-07" }, { id: BASE }, { id: DELUXE }];
  assert.deepEqual(readWatchlist(list), { ids: [DELUXE, BASE], errors: [] });
});

test("readWatchlist rejects entries that are not PS Store product ids", () => {
  const list = [{ id: "../../etc/passwd" }, { id: `${DELUXE}?x=1` }, { id: DELUXE.toLowerCase() }, { id: 42 }, "x"];
  const { ids, errors } = readWatchlist(list);
  assert.deepEqual(ids, []);
  assert.equal(errors.length, 5);
});

test("readWatchlist throws when the watchlist is not a list", () => {
  assert.throws(() => readWatchlist({ id: DELUXE }), /list/);
});

test("formatMessage shows prices, discount, end date and time in UTC-3, store link and web link", () => {
  const product = { name: "Marvel’s Spider-Man 2 Digital Deluxe Edition", image: null, base: 7999, price: 3999, currency: "USD", psPlus: false, endTime: 1797926340000 };
  assert.equal(formatMessage(DELUXE, product), DELUXE_MESSAGE);
});

test("formatMessage tags PS Plus and skips a missing end date", () => {
  const product = { name: "Game", image: null, base: 6999, price: 4899, currency: "USD", psPlus: true, endTime: null };
  assert.equal(
    formatMessage(DELUXE, product),
    `🔥 Game: US$48.99 (was US$69.99, -30%) [PS Plus] https://store.playstation.com/en-us/product/${DELUXE}\nAdd or remove games: https://nicob201.github.io/ps5-dash/`,
  );
});

test("notifies a new discount once and stays quiet on the next run", async () => {
  const first = await run([DELUXE], EMPTY);
  assert.deepEqual(first.sent, [DELUXE_MESSAGE]);
  assert.equal(first.prices.games[DELUXE]?.notified, DELUXE_OFFER);
  assert.deepEqual(first.errors, []);

  const second = await run([DELUXE], first.prices);
  assert.deepEqual(second.sent, []);
  assert.equal(second.prices.games[DELUXE]?.notified, DELUXE_OFFER);
});

test("notifies again when the offer changes", async () => {
  const before = await run([DELUXE], EMPTY);
  const older = before.prices.games[DELUXE]!;
  const previous: Prices = { ...before.prices, games: { [DELUXE]: { ...older, notified: "4999:1797926340000" } } };
  assert.deepEqual((await run([DELUXE], previous)).sent, [DELUXE_MESSAGE]);
});

test("the link preview shows the game's store page, not the web app", async () => {
  const { previews } = await run([DELUXE], EMPTY);
  assert.deepEqual(previews, [`https://store.playstation.com/en-us/product/${DELUXE}`]);
});

test("does not notify full price and clears an ended offer", async () => {
  const before = await run([BASE], EMPTY);
  const previous: Prices = { ...before.prices, games: { [BASE]: { ...before.prices.games[BASE]!, notified: "4999:1" } } };
  const { sent, prices } = await run([BASE], previous);
  assert.deepEqual(sent, []);
  assert.equal(prices.games[BASE]?.notified, null);
});

test("a failed page is reported and keeps its last known data, others still update", async () => {
  const known = { name: "Old", image: null, base: 100, price: 50, currency: "USD", psPlus: false, endTime: null, notified: "50:null" };
  const previous: Prices = { updatedAt: NOW.toISOString(), games: { [MISSING]: known } };
  const { prices, errors, sent } = await run([MISSING, DELUXE], previous);
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, new RegExp(MISSING));
  assert.deepEqual(prices.games[MISSING], known);
  assert.equal(prices.games[DELUXE]?.price, 3999);
  assert.deepEqual(sent, [DELUXE_MESSAGE]);
});

test("a message that failed to send is reported and retried next run", async () => {
  const failed = await run([DELUXE], EMPTY, { failSend: true });
  assert.equal(failed.errors.length, 1);
  assert.match(failed.errors[0]!, /Telegram down/);
  assert.equal(failed.prices.games[DELUXE]?.notified, null);
  assert.deepEqual((await run([DELUXE], failed.prices)).sent, [DELUXE_MESSAGE]);
});

test("games removed from the watchlist leave prices.json", async () => {
  const both = await run([DELUXE, BASE], EMPTY);
  const { prices } = await run([DELUXE], both.prices);
  assert.deepEqual(Object.keys(prices.games), [DELUXE]);
});

test("updatedAt changes only on new data or after 30 days without changes", async () => {
  const first = await run([BASE], EMPTY);
  assert.equal(first.prices.updatedAt, NOW.toISOString());

  const recent = { ...first.prices, updatedAt: "2026-11-08T12:00:00.000Z" }; // 29 days before NOW
  assert.equal((await run([BASE], recent)).prices.updatedAt, "2026-11-08T12:00:00.000Z");
  assert.equal((await run([BASE, DELUXE], recent)).prices.updatedAt, NOW.toISOString());

  const stale = { ...first.prices, updatedAt: "2026-11-06T12:00:00.000Z" }; // 31 days before NOW
  assert.equal((await run([BASE], stale)).prices.updatedAt, NOW.toISOString());
});
