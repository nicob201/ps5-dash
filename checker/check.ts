import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { argentinaTime, percentOff, usd } from "./format.ts";
import { parseProduct, PRODUCT_ID, STORE_URL, type Product } from "./psstore.ts";

export type Game = Product & { notified: string | null };
export type Prices = { updatedAt: string; games: Record<string, Game> };
type Deps = { fetchPage: (id: string) => Promise<string>; send: (text: string, previewUrl: string) => Promise<void>; now: Date };

// GitHub pauses scheduled workflows after 60 days without repo activity.
const KEEPALIVE_MS = 30 * 24 * 60 * 60 * 1000;
const DATA_DIR = "data";
const WEB_URL = "https://nicob201.github.io/ps5-dash/";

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

export function formatMessage(id: string, p: Product): string {
  const off = percentOff(p.price, p.base);
  const until = p.endTime === null ? null : `until ${argentinaTime(p.endTime)}`;
  const deal = [`🔥 ${p.name}: ${usd(p.price)} (was ${usd(p.base)}, -${off}%)`, until, p.psPlus ? "[PS Plus]" : null, STORE_URL + id]
    .filter(Boolean)
    .join(" ");
  return `${deal}\nAdd or remove games: ${WEB_URL}`;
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
        await deps.send(formatMessage(id, product), STORE_URL + id);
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

  // The message also links the web app: pin the preview to the game's store page.
  const send = async (text: string, previewUrl: string) => {
    // The URL holds the token: never put it in an error message.
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, link_preview_options: { url: previewUrl } }),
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
