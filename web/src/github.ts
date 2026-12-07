import type { Prices } from "../../checker/check.ts";

export type Entry = { id: string; addedAt: string };
export type Watchlist = { entries: Entry[]; sha: string };

const API = "https://api.github.com/repos/nicob201/ps5-dash";

function call(path: string, token: string | null, init: RequestInit = {}): Promise<Response> {
  return fetch(API + path, {
    ...init,
    cache: "no-store", // GitHub marks responses cacheable for 60 s; after a save the page must see the new commit
    headers: {
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
}

async function fail(res: Response, what: string): Promise<never> {
  // GitHub explains errors in a JSON body; the status alone still says enough when there is none.
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  throw new Error(`${what} failed: GitHub answered ${res.status} ${body.message ?? ""}`.trim());
}

const fromBase64 = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
const toBase64 = (text: string) => btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(""));

async function readFile(name: string, token: string | null): Promise<{ data: unknown; sha: string }> {
  const res = await call(`/contents/${name}?ref=data`, token);
  if (!res.ok) return fail(res, `Reading ${name}`);
  const body = (await res.json()) as { content: string; sha: string };
  return { data: JSON.parse(fromBase64(body.content)), sha: body.sha };
}

export async function loadWatchlist(token: string | null): Promise<Watchlist> {
  const { data, sha } = await readFile("watchlist.json", token);
  if (!Array.isArray(data) || !data.every((e) => typeof e?.id === "string")) throw new Error("watchlist.json is not a list of games");
  return { entries: data, sha };
}

export async function loadPrices(token: string | null): Promise<Prices> {
  const { data } = await readFile("prices.json", token);
  if (typeof data !== "object" || data === null || typeof (data as Prices).games !== "object") throw new Error("prices.json has no games");
  return data as Prices;
}

/** Commits change(entries) to watchlist.json on the data branch. */
export async function saveWatchlist(token: string, current: Watchlist, change: (entries: Entry[]) => Entry[], message: string): Promise<Watchlist> {
  const put = async (base: Watchlist) => {
    const entries = change(base.entries);
    const content = toBase64(`${JSON.stringify(entries, null, 2)}\n`);
    const res = await call("/contents/watchlist.json", token, { method: "PUT", body: JSON.stringify({ message, content, sha: base.sha, branch: "data" }) });
    return { res, entries };
  };
  let { res, entries } = await put(current);
  // Saved meanwhile from another tab or device: apply the change on top of that version, once.
  if (res.status === 409) ({ res, entries } = await put(await loadWatchlist(token)));
  if (!res.ok) return fail(res, "Saving the watchlist");
  const { content } = (await res.json()) as { content: { sha: string } };
  return { entries, sha: content.sha };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reloads prices.json until the game has a price. False when it has none after all tries. */
export async function waitForPrice(token: string, id: string, onPrices: (prices: Prices) => void, { tries = 18, every = 10_000 } = {}): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    await sleep(every);
    try {
      const latest = await loadPrices(token);
      onPrices(latest);
      if (latest.games[id]) return true;
    } catch {
      // The game is already saved, so a failed read is not a failed add. Keep trying; if every read fails, the caller reports the timeout.
    }
  }
  return false;
}

/** Starts check.yml now instead of waiting for its next scheduled run. */
export async function runCheck(token: string): Promise<void> {
  const res = await call("/actions/workflows/check.yml/dispatches", token, { method: "POST", body: JSON.stringify({ ref: "main" }) });
  if (!res.ok) return fail(res, "Starting the price check");
}
