export const usd = (cents: number) => `US$${(cents / 100).toFixed(2)}`;

export const percentOff = (price: number, base: number) => Math.round((1 - price / base) * 100);

// "dd/mm HH:mm" in UTC-3 (Argentina, no DST): the owner reads every date in that zone.
export function argentinaTime(ms: number): string {
  const iso = new Date(ms - 3 * 60 * 60 * 1000).toISOString();
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}`;
}
