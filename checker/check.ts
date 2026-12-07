import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { parseProduct, type Product } from "./psstore.ts";

export type Game = Product & { notified: string | null };
export type Prices = { updatedAt: string; games: Record<string, Game> };
type Deps = { fetchPage: (id: string) => Promise<string>; send: (text: string) => Promise<void>; now: Date };

// PS Store product id, e.g. UP9000-PPSA03016_00-MSM2DDE000000000. It goes into a URL, so nothing else passes.
const PRODUCT_ID = /^[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_\d{2}-[A-Z0-9]{16}$/;
const STORE_URL = "https://store.playstation.com/en-us/product/";
// GitHub pauses scheduled workflows after 60 days without repo activity.
const KEEPALIVE_MS = 30 * 24 * 60 * 60 * 1000;
const DATA_DIR = "data";

export function readWatchlist(list: unknown): { ids: string[]; errors: string[] } {
  if (!Array.isArray(list)) throw new Error("watchlist.json must be a list");
  const ids = new Set<string>();
  const errors: string[] = [];
  for (const entry of list) {
    const id: unknown = typeof entry === "object" && entry !== null ? (entry as { id?: unknown }).id : undefined;
    if (typeof id === "string" && PRODUCT_ID.test(id)) ids.add(id);
    else errors.push(`watchlist: invalid entry ${JSON.stringify(entry)}`);
  }
  return { ids: [...ids], errors };
}

const usd = (cents: number) => `US$${(cents / 100).toFixed(2)}`;

// "dd/mm HH:mm" in UTC-3 (Argentina, no DST): the owner reads every date in that zone.
function argentinaTime(ms: number): string {
  const iso = new Date(ms - 3 * 60 * 60 * 1000).toISOString();
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}`;
}

export function formatMessage(id: string, p: Product): string {
  const off = Math.round((1 - p.price / p.base) * 100);
  const until = p.endTime === null ? null : `until ${argentinaTime(p.endTime)}`;
  return [`🔥 ${p.name}: ${usd(p.price)} (was ${usd(p.base)}, -${off}%)`, until, p.psPlus ? "[PS Plus]" : null, STORE_URL + id]
    .filter(Boolean)
    .join(" ");
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function checkAll(ids: string[], previous: Prices, deps: Deps): Promise<{ prices: Prices; errors: string[] }> {
  const games: Record<string, Game> = {};
  const errors: string[] = [];

  for (const id of ids) {
    const old = previous.games[id];
    let product: Product;
    try {
      product = parseProduct(await deps.fetchPage(id), id);
    } catch (e) {
      errors.push(`${id}: ${message(e)}`);
      if (old) games[id] = old;
      continue;
    }
    // One message per offer: a new or deeper price, or a new end date, notifies again.
    const offer = product.price < product.base ? `${product.price}:${product.endTime}` : null;
    let notified = offer;
    if (offer && offer !== old?.notified) {
      try {
        await deps.send(formatMessage(id, product));
      } catch (e) {
        errors.push(`${id}: Telegram: ${message(e)}`);
        notified = old?.notified ?? null; // retried on the next run
      }
    }
    games[id] = { ...product, notified };
  }

  const unchanged = JSON.stringify(games) === JSON.stringify(previous.games);
  const fresh = deps.now.getTime() - Date.parse(previous.updatedAt) < KEEPALIVE_MS;
  return { prices: { updatedAt: unchanged && fresh ? previous.updatedAt : deps.now.toISOString(), games }, errors };
}

async function fetchPage(id: string): Promise<string> {
  await sleep(1000); // be gentle with the store
  const res = await fetch(STORE_URL + id, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`PS Store HTTP ${res.status}`);
  return res.text();
}

async function readPrices(): Promise<Prices> {
  try {
    return JSON.parse(await readFile(`${DATA_DIR}/prices.json`, "utf8")) as Prices;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { updatedAt: new Date(0).toISOString(), games: {} };
    throw e;
  }
}

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set");

  const send = async (text: string) => {
    // The URL holds the token: never put it in an error message.
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`sendMessage HTTP ${res.status}`);
  };

  const watchlist = readWatchlist(JSON.parse(await readFile(`${DATA_DIR}/watchlist.json`, "utf8")));
  const { prices, errors } = await checkAll(watchlist.ids, await readPrices(), { fetchPage, send, now: new Date() });
  await writeFile(`${DATA_DIR}/prices.json`, `${JSON.stringify(prices, null, 2)}\n`);

  const all = [...watchlist.errors, ...errors];
  for (const e of all) console.error(e);
  console.log(`checked ${watchlist.ids.length} games, ${all.length} errors`);
  if (all.length > 0) process.exitCode = 1;
}

if (import.meta.main) await main();
