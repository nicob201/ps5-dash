import type { Game } from "../../checker/check.ts";
import { percentOff } from "../../checker/format.ts";
import type { Entry } from "./github.ts";

export const PAGE_SIZE = 12;

export const SORTS = {
  discount: "Biggest discount",
  price: "Lowest price",
  added: "Recently added",
  name: "Name (A–Z)",
} as const;
export type Sort = keyof typeof SORTS;

export type Row = { entry: Entry; game: Game | undefined; off: number };

/** A sort saved in the browser, or the default when it is missing or unknown. */
export const parseSort = (value: string | null): Sort => (value !== null && Object.hasOwn(SORTS, value) ? (value as Sort) : "discount");

const pricedFirst = (a: Row, b: Row) => Number(!a.game) - Number(!b.game);
const newestFirst = (a: Row, b: Row) => (a.entry.addedAt < b.entry.addedAt ? 1 : a.entry.addedAt > b.entry.addedAt ? -1 : 0);
const label = (r: Row) => r.game?.name ?? r.entry.id;

const compare: Record<Sort, (a: Row, b: Row) => number> = {
  discount: (a, b) => pricedFirst(a, b) || b.off - a.off,
  price: (a, b) => pricedFirst(a, b) || (a.game && b.game ? a.game.price - b.game.price : 0),
  added: () => 0, // newestFirst breaks every tie
  name: (a, b) => label(a).localeCompare(label(b), "en", { sensitivity: "base", numeric: true }),
};

export function sortRows(entries: Entry[], games: Record<string, Game>, sort: Sort): Row[] {
  return entries
    .map((entry) => {
      const game = games[entry.id];
      return { entry, game, off: game && game.price < game.base ? percentOff(game.price, game.base) : 0 };
    })
    .sort((a, b) => compare[sort](a, b) || newestFirst(a, b));
}

/** One page of rows, counted from 0. A page past the end gives the last page. */
export function pageOf<T>(rows: T[], page: number): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(Math.max(0, page), pages - 1);
  return { items: rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE), page: current, pages };
}
