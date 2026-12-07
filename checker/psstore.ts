export type Product = {
  name: string;
  image: string | null;
  base: number; // cents
  price: number; // cents
  currency: string;
  psPlus: boolean;
  endTime: number | null; // ms since epoch
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isCents = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

// The page embeds several Apollo caches, each holding part of the product's data.
function cacheEntries(html: string): [string, unknown][] {
  const entries: [string, unknown][] = [];
  for (const [, text] of html.matchAll(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    let data: unknown;
    try {
      data = JSON.parse(text ?? "");
    } catch {
      continue; // an unrelated block; missing product data still fails below
    }
    if (isObj(data) && isObj(data.cache)) entries.push(...Object.entries(data.cache));
  }
  return entries;
}

function toOffer(price: Obj, id: string): Omit<Product, "name" | "image"> {
  const { basePriceValue: base, discountedValue: value, currencyCode: currency, endTime } = price;
  if (!isCents(base) || !isCents(value) || typeof currency !== "string") {
    throw new Error(`${id}: unexpected price format ${JSON.stringify({ base, value, currency })}`);
  }
  if (endTime !== null && !(typeof endTime === "string" && /^\d+$/.test(endTime))) {
    throw new Error(`${id}: unexpected endTime ${JSON.stringify(endTime)}`);
  }
  return {
    base,
    price: value,
    currency,
    psPlus: Array.isArray(price.serviceBranding) && price.serviceBranding.includes("PS_PLUS"),
    endTime: endTime === null ? null : Number(endTime),
  };
}

/** Reads name, cover and best current price of one product from its PS Store page. */
export function parseProduct(html: string, id: string): Product {
  let name: string | undefined;
  let image: string | null = null;
  const offers: Omit<Product, "name" | "image">[] = [];

  for (const [key, value] of cacheEntries(html)) {
    if (!isObj(value)) continue;
    if (key === `Product:${id}`) {
      if (typeof value.name === "string" && value.name) name ??= value.name;
      const master = Array.isArray(value.media) ? value.media.find((m) => isObj(m) && m.role === "MASTER") : undefined;
      if (isObj(master) && typeof master.url === "string" && master.url.startsWith("https://")) image ??= master.url;
    }
    // Key: GameCTA:<type>:<action>:<sku>:<reward>. The page also lists other editions' SKUs.
    const sku = key.split(":")[3];
    if (key.startsWith("GameCTA:") && sku?.startsWith(`${id}-`) && isObj(value.price)) {
      // Free with a subscription (PS Plus Game Catalog) is access, not a discount.
      if (value.price.isFree === true && value.price.isTiedToSubscription === true) continue;
      offers.push(toOffer(value.price, id));
    }
  }

  if (!name) throw new Error(`${id}: no product name on the page, the PS Store format may have changed`);
  const best = offers.sort((a, b) => a.price - b.price)[0];
  if (!best) throw new Error(`${id}: no price on the page, the PS Store format may have changed`);
  return { name, image, ...best };
}
