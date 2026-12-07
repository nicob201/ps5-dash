import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Prices } from "../../checker/check.ts";
import { argentinaTime, usd } from "../../checker/format.ts";
import { parseStoreLink, STORE_URL } from "../../checker/psstore.ts";
import { loadPrices, loadWatchlist, runCheck, saveWatchlist, waitForPrice, type Entry, type Watchlist } from "./github.ts";
import { PAGE_SIZE, pageOf, parseSort, sortRows, SORTS, type Sort } from "./list.ts";

const TOKEN_KEY = "ps5-dash-token";
const SORT_KEY = "ps5-dash-sort";
const CHECK_RUNS = "https://github.com/nicob201/ps5-dash/actions/workflows/check.yml";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const thumb = (url: string) => (url.includes("?") ? url : `${url}?w=192`); // the PS image CDN resizes on request

export function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [watchlist, setWatchlist] = useState<Watchlist | null>(null);
  const [prices, setPrices] = useState<Prices | null>(null);
  const [link, setLink] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState(() => parseSort(localStorage.getItem(SORT_KEY)));
  const [page, setPage] = useState(0);
  const listTop = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true; // a slower load for the previous token must not overwrite this one
    Promise.all([loadWatchlist(token), loadPrices(token)])
      .then(([w, p]) => {
        if (!current) return;
        setWatchlist(w);
        setPrices(p);
      })
      .catch((e) => {
        if (current) setError(message(e));
      });
    return () => {
      current = false;
    };
  }, [token]);

  async function run(label: string, action: () => Promise<void>) {
    setError(null);
    setStatus(label);
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setStatus(null);
    }
  }

  function saveToken(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get("token") ?? "").trim();
    if (!value) return;
    localStorage.setItem(TOKEN_KEY, value);
    setError(null);
    setToken(value);
  }

  function forgetToken() {
    localStorage.removeItem(TOKEN_KEY);
    setError(null);
    setToken(null);
  }

  function add(e: FormEvent) {
    e.preventDefault();
    if (!token || !watchlist) return;
    let id: string;
    try {
      id = parseStoreLink(link);
    } catch (err) {
      setError(message(err));
      return;
    }
    if (watchlist.entries.some((x) => x.id === id)) {
      setError("That game is already on the list.");
      return;
    }
    const entry: Entry = { id, addedAt: new Date().toISOString() };
    void run("Saving…", async () => {
      const saved = await saveWatchlist(token, watchlist, (list) => (list.some((x) => x.id === id) ? list : [...list, entry]), `Add ${id}`);
      setWatchlist(saved);
      setLink("");
      await runCheck(token);
      setStatus("Checking the price. It takes about a minute.");
      // The check commits prices.json when it finishes; wait for it up to 3 minutes.
      let latest = prices;
      const priced = await waitForPrice(token, id, (p) => {
        latest = p;
        setPrices(p);
      });
      if (!priced) setError("The game was added, but it has no price after 3 minutes. Open “see the price checks” in its row to find out why.");
      // Show the page where the new game landed.
      const at = sortRows(saved.entries, latest?.games ?? {}, sort).findIndex((r) => r.entry.id === id);
      setPage(Math.floor(at / PAGE_SIZE));
    });
  }

  function remove(id: string) {
    if (!token || !watchlist) return;
    void run("Saving…", async () => {
      setWatchlist(await saveWatchlist(token, watchlist, (list) => list.filter((x) => x.id !== id), `Remove ${id}`));
    });
  }

  function changeSort(value: Sort) {
    localStorage.setItem(SORT_KEY, value);
    setSort(value);
    setPage(0);
  }

  function turnPage(to: number) {
    setPage(to);
    listTop.current?.scrollIntoView({ block: "start" });
  }

  const rows = sortRows(watchlist?.entries ?? [], prices?.games ?? {}, sort);
  const shown = pageOf(rows, page);
  const busy = status !== null;

  return (
    <main>
      <header>
        <h1>PS5 deals</h1>
        {token && (
          <button type="button" className="quiet" onClick={forgetToken}>
            Forget token
          </button>
        )}
        <p className="meta">
          {prices
            ? `Last price change ${argentinaTime(Date.parse(prices.updatedAt))}, Argentina time. Prices are checked every 3 hours.`
            : "Loading the list…"}
        </p>
      </header>

      {token ? (
        <form className="bar" onSubmit={add}>
          <label className="sr-only" htmlFor="link">
            PS Store link
          </label>
          <input
            id="link"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="Paste a PS Store link"
            inputMode="url"
            autoComplete="off"
            disabled={busy}
          />
          <button disabled={busy || !watchlist}>Add game</button>
        </form>
      ) : (
        <form className="token" onSubmit={saveToken}>
          <p>
            View only. To add or remove games, paste a GitHub token for ps5-dash with read and write access to Contents and Actions. It stays in
            this browser.
          </p>
          <div className="bar">
            <label className="sr-only" htmlFor="token">
              GitHub token
            </label>
            <input id="token" name="token" type="password" placeholder="github_pat_…" autoComplete="off" />
            <button>Save token</button>
          </div>
        </form>
      )}

      <div aria-live="polite">
        {status && <p className="status">{status}</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>

      {watchlist && rows.length === 0 && <p className="empty">No games yet.{token && " Paste a PS Store link above to start watching one."}</p>}

      {rows.length > 1 && (
        <div className="sort" ref={listTop}>
          <label htmlFor="sort">Sort by</label>
          <select id="sort" value={sort} onChange={(e) => changeSort(parseSort(e.target.value))} disabled={busy}>
            {Object.entries(SORTS).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}

      {rows.length > 0 && (
        <ul className="games">
          {shown.items.map(({ entry, game, off }) => (
            <li key={entry.id} className={off > 0 ? "game deal" : "game"}>
              {game?.image ? <img src={thumb(game.image)} alt="" width="96" height="96" loading="lazy" /> : <div className="cover" />}
              <div className="info">
                <h2>
                  <a href={STORE_URL + entry.id}>{game?.name ?? entry.id}</a>
                </h2>
                {game ? (
                  <p className="price">
                    <strong>{usd(game.price)}</strong>
                    {off > 0 && (
                      <s>
                        <span className="sr-only">was </span>
                        {usd(game.base)}
                      </s>
                    )}
                    {game.psPlus && <span className="plus">PS Plus</span>}
                  </p>
                ) : (
                  <p className="meta">
                    No price yet. If this lasts, <a href={CHECK_RUNS}>see the price checks</a>.
                  </p>
                )}
                <p className="meta actions">
                  {off > 0 && game?.endTime != null && <span>Ends {argentinaTime(game.endTime)}</span>}
                  {token && (
                    <button type="button" className="quiet" onClick={() => remove(entry.id)} disabled={busy}>
                      Remove<span className="sr-only"> {game?.name ?? entry.id}</span>
                    </button>
                  )}
                </p>
              </div>
              {off > 0 && <p className="off">−{off}%</p>}
            </li>
          ))}
        </ul>
      )}

      {shown.pages > 1 && (
        <nav className="pager" aria-label="Pages">
          <button type="button" className="quiet" onClick={() => turnPage(shown.page - 1)} disabled={shown.page === 0}>
            Previous
          </button>
          <span aria-live="polite">
            Page {shown.page + 1} of {shown.pages}
          </span>
          <button type="button" className="quiet" onClick={() => turnPage(shown.page + 1)} disabled={shown.page === shown.pages - 1}>
            Next
          </button>
        </nav>
      )}
    </main>
  );
}
