/** Made-up tables. The same seed always gives the same rows, so tests and samples agree. */

/** A small seeded random number generator (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bell(next: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
}

function pick<T>(next: () => number, options: readonly (readonly [T, number])[]): T {
  let left = next() * options.reduce((t, [, weight]) => t + weight, 0);
  for (const [value, weight] of options) if ((left -= weight) < 0) return value;
  return options[options.length - 1][0];
}

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const BIKE_HEADER = ['Date', 'Station', 'Rider', 'Bike', 'Minutes', 'Distance (km)', 'Fare', 'Temperature (°C)', 'Rating'];

/** A year of bike hires in a town that does not exist. */
export function bikeHires(count: number, seed = 7): string[][] {
  const next = random(seed);
  const start = Date.UTC(2025, 0, 1);
  const rows: { at: number; cells: string[] }[] = [];
  while (rows.length < count) {
    const day = Math.floor(next() * 365);
    const at = start + day * DAY;
    const temperature = 23 - 8 * Math.cos(((day - 15) / 365) * 2 * Math.PI) + bell(next) * 2.5;
    // Very hot and very cold days are quiet, so some of the hires on them never happen.
    if (next() > 1 - Math.min(0.75, Math.abs(temperature - 25) / 16)) continue;
    const weekday = new Date(at).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    const station = pick(next, [['Old Mill', 26], ['Lakeside', weekend ? 38 : 16], ['Central Market', 22], ['University', weekend ? 6 : 24], ['Hilltop', 9], ['Clock Tower', 7]]);
    const rider = next() < (station === 'Lakeside' ? 0.4 : 0.75) ? 'Member' : 'Visitor';
    const bike = pick<'Classic' | 'Electric' | 'Cargo'>(next, [['Classic', 58], ['Electric', station === 'Hilltop' ? 80 : 32], ['Cargo', 6]]);
    const minutes = Math.max(3, Math.round((rider === 'Visitor' ? 42 : 18) * Math.exp(bell(next) * 0.45)));
    const speed = { Classic: 12, Electric: 17, Cargo: 9 }[bike] + bell(next) * 1.5;
    const distance = Math.max(0.2, (minutes / 60) * speed);
    const fare = (rider === 'Member' ? 5 : 20) + minutes * { Classic: 1, Electric: 1.8, Cargo: 2.2 }[bike];
    const rating = next() < 0.35 ? '' : String(Math.max(1, Math.min(5, Math.round(4.3 + bell(next) * 0.8 - (minutes > 70 ? 0.6 : 0)))));
    rows.push({ at, cells: [isoDay(at), station, rider, bike, String(minutes), distance.toFixed(1), `₹${fare.toFixed(2)}`, temperature.toFixed(1), rating] });
  }
  return rows.sort((a, b) => a.at - b.at).map((row) => row.cells);
}

export const PRICE_HEADER = ['Week', 'Product', 'Store', 'Price', 'On sale'];

/** Weekly prices of five products in four made-up shops, one of which has a habit. */
export function shopPrices(seed = 11): string[][] {
  const next = random(seed);
  const products: [string, number][] = [['Headphones', 8990], ['Desk lamp', 1890], ['Backpack', 2490], ['Kettle', 1590], ['Keyboard', 3990]];
  const stores: [string, number][] = [['Northgate', 1], ['Bright & Co', 1.04], ['Papaya', 0.97], ['Corner Cart', 1.02]];
  const rows: string[][] = [];
  const start = Date.UTC(2025, 0, 6);
  const level = new Map<string, number>();
  for (let week = 0; week < 52; week++) {
    for (const [product, base] of products) {
      for (const [store, factor] of stores) {
        const key = `${product}/${store}`;
        const drift = (level.get(key) ?? 1) * (1 + bell(next) * 0.008);
        level.set(key, drift);
        let price = base * factor * drift;
        let sale = false;
        if (store === 'Bright & Co') {
          // It raises its prices for three weeks, and then "cuts" them back to where they were.
          const phase = week % 17;
          if (phase >= 11 && phase < 14) price *= 1.3;
          if (phase >= 14 && phase < 16) sale = true;
        } else if (next() < 0.06) {
          price *= 0.85;
          sale = true;
        }
        rows.push([isoDay(start + week * 7 * DAY), product, store, `₹${Math.round(price / 10) * 10 - 1}`, sale ? 'Yes' : 'No']);
      }
    }
  }
  return rows;
}
