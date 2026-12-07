import { test } from "node:test";
import assert from "node:assert/strict";
import type { Game } from "../../checker/check.ts";
import { PAGE_SIZE, pageOf, parseSort, sortRows, type Sort } from "./list.ts";

const game = (name: string, base: number, price = base): Game => ({ name, image: null, base, price, currency: "USD", psPlus: false, endTime: null, notified: null });
const entry = (id: string, day: number) => ({ id, addedAt: `2026-12-${String(day).padStart(2, "0")}T12:00:00.000Z` });

// Added on days 1 to 5. No price yet for "new".
const entries = [entry("half", 1), entry("full-old", 2), entry("cheap", 3), entry("full-new", 4), entry("new", 5)];
const games: Record<string, Game> = {
  half: game("Ratchet & Clank", 6999, 3499), // -50%
  "full-old": game("spider-Man 10", 6999),
  cheap: game("Astro Bot", 5999, 4799), // -20%
  "full-new": game("Spider-Man 2", 6999),
};
const order = (sort: Sort) => sortRows(entries, games, sort).map((r) => r.entry.id);

test("sorting by discount puts the deepest first, then full price newest first, then games with no price yet", () => {
  assert.deepEqual(order("discount"), ["half", "cheap", "full-new", "full-old", "new"]);
  assert.deepEqual(
    sortRows(entries, games, "discount").map((r) => r.off),
    [50, 20, 0, 0, 0],
  );
});

test("sorting by price puts the cheapest first and games with no price yet last", () => {
  assert.deepEqual(order("price"), ["half", "cheap", "full-new", "full-old", "new"]);
});

test("sorting by date puts the most recently added first", () => {
  assert.deepEqual(order("added"), ["new", "full-new", "cheap", "full-old", "half"]);
});

test("sorting by name ignores case, orders numbers naturally and uses the id when there is no name yet", () => {
  assert.deepEqual(order("name"), ["cheap", "new", "half", "full-new", "full-old"]);
});

test("an unknown saved sort falls back to biggest discount", () => {
  assert.equal(parseSort("price"), "price");
  assert.equal(parseSort("cheapest"), "discount");
  assert.equal(parseSort(null), "discount");
});

test("pages hold 12 games and a page past the end shows the last one", () => {
  const rows = Array.from({ length: 25 }, (_, i) => i);
  assert.equal(PAGE_SIZE, 12);
  assert.deepEqual(pageOf(rows, 0), { items: rows.slice(0, 12), page: 0, pages: 3 });
  assert.deepEqual(pageOf(rows, 2), { items: [24], page: 2, pages: 3 });
  assert.deepEqual(pageOf(rows, 7), { items: [24], page: 2, pages: 3 });
  assert.deepEqual(pageOf([], 3), { items: [], page: 0, pages: 1 });
});
