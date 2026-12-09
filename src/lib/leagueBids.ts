// How a manager bids and trades, read from his transfers: the amounts he pays show his habit (round sums, always
// …999, a favourite ending), which tells you what it takes to outbid him by a hair.
import { mio, type Transfer } from "./leagueMoney.ts";

export type BidPattern = { text: string; tip?: string };

/** Fewer buys than this say nothing about a habit. */
export const MIN_BUYS = 8;

const STEPS: [number, string][] = [[1_000_000, "die Million"], [100_000, "100.000"], [10_000, "10.000"], [1000, "1.000"]];
const top = (keys: (string | number)[]) => {
  const tally = new Map<string | number, number>();
  for (const k of keys) tally.set(k, (tally.get(k) ?? 0) + 1);
  return [...tally].sort((a, b) => b[1] - a[1])[0];
};

/** The habit in the prices of a manager's buys from Kickbase (his winning bids), if he has bought enough. */
export function bidPattern(prices: number[]): BidPattern | undefined {
  const n = prices.length;
  if (n < MIN_BUYS) return undefined;
  const of = (count: number) => `${count} von ${n} Käufen`;
  for (const [unit, label] of STEPS) {
    const round = prices.filter((p) => p % unit === 0).length;
    if (round / n >= 0.7) return { text: `Glatte Gebote, auf ${label} genau (${of(round)}).`, tip: "Ein paar Euro über der glatten Zahl reichen." };
  }
  const [ending, times] = top(prices.map((p) => String(p % 1000).padStart(3, "0")));
  if (times / n >= 0.25) {
    return { text: `Gebote enden meist auf ${ending} (${of(times)}).`, ...(ending === "999" ? { tip: "Die runde Zahl darüber schlägt ihn." } : {}) };
  }
  const [digit, often] = top(prices.map((p) => p % 10));
  if (often / n >= 0.6) return { text: `Gebote enden fast immer auf ${digit} (${of(often)}).` };
  return { text: "Krumme Gebote ohne festes Muster." };
}

export type TradeStats = {
  /** Players bought and sold again. */
  trips: number;
  /** How many of them made money, and what they made in all. */
  won: number; profit: number;
  /** Median days between buying and selling. */
  holdDays: number;
  dearest?: { name: string; price: number };
};

/** What a manager's trading comes to: every player he bought and sold again, whoever was on the other side. */
export function tradeStats(transfers: Transfer[]): TradeStats {
  const held = new Map<string, Transfer>();
  const gains: number[] = [], holds: number[] = [];
  let dearest: Transfer | undefined;
  for (const t of [...transfers].sort((a, b) => a.at.localeCompare(b.at) || Number(b.buy) - Number(a.buy))) {
    if (t.buy) {
      held.set(t.player, t);
      if (!dearest || t.price > dearest.price) dearest = t;
    } else {
      const b = held.get(t.player);
      if (b) {
        gains.push(t.price - b.price);
        holds.push((Date.parse(t.at) - Date.parse(b.at)) / 86_400_000);
      }
      held.delete(t.player);
    }
  }
  holds.sort((a, b) => a - b);
  return {
    trips: gains.length, won: gains.filter((g) => g > 0).length, profit: gains.reduce((s, g) => s + g, 0),
    holdDays: holds.length ? Math.round(holds[Math.floor(holds.length / 2)]) : 0,
    ...(dearest ? { dearest: { name: dearest.name ?? "", price: dearest.price } } : {}),
  };
}

/** "61 % mit Gewinn, +85,1 Mio. · meist 4 Tage gehalten" */
export function tradeLine(s: TradeStats): string | undefined {
  if (!s.trips) return undefined;
  const sign = s.profit > 0 ? "+" : "";
  return `${Math.round((s.won / s.trips) * 100)} % mit Gewinn, ${sign}${mio(s.profit)} · meist ${s.holdDays} ${s.holdDays === 1 ? "Tag" : "Tage"} gehalten`;
}
