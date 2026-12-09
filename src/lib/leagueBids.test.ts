import { describe, expect, it } from "vitest";
import type { Transfer } from "./leagueMoney.ts";
import { bidPattern, tradeLine, tradeStats } from "./leagueBids.ts";

describe("bidPattern", () => {
  const times = (n: number, price: (i: number) => number) => Array.from({ length: n }, (_, i) => price(i));

  it("says nothing from a handful of buys", () => {
    expect(bidPattern(times(7, () => 1_000_000))).toBeUndefined();
  });

  it("finds round bids at their coarsest step", () => {
    expect(bidPattern([...times(8, (i) => (i + 3) * 100_000), 4_200_001, 3_000_000])).toEqual({ text: "Glatte Gebote, auf 100.000 genau (9 von 10 Käufen).", tip: "Ein paar Euro über der glatten Zahl reichen." });
    expect(bidPattern(times(10, (i) => 13_355_000 + i * 7000))?.text).toBe("Glatte Gebote, auf 1.000 genau (10 von 10 Käufen).");
  });

  it("finds a favourite ending, with what beats …999", () => {
    expect(bidPattern([...times(6, (i) => 5_699_999 + i * 1_000_000), 1_234_567, 2_345_678, 3_456_781, 4_111_222])).toEqual({ text: "Gebote enden meist auf 999 (6 von 10 Käufen).", tip: "Die runde Zahl darüber schlägt ihn." });
    expect(bidPattern([...times(4, (i) => 1_511_111 + i * 1000), ...times(6, (i) => 2_000_123 + i * 137)])).toEqual({ text: "Gebote enden meist auf 111 (4 von 10 Käufen)." });
  });

  it("falls back to the last digit, then to no pattern", () => {
    expect(bidPattern(times(10, (i) => 1_000_009 + i * 130))?.text).toBe("Gebote enden fast immer auf 9 (10 von 10 Käufen).");
    expect(bidPattern(times(10, (i) => 1_000_000 + i * 1237 + i))?.text).toBe("Krumme Gebote ohne festes Muster.");
  });
});

describe("tradeStats", () => {
  const t = (player: string, buy: boolean, price: number, day: number, name?: string): Transfer =>
    ({ player, buy, price, at: `2026-09-${String(day).padStart(2, "0")}T10:00:00Z`, market: true, ...(name ? { name } : {}) });

  it("reckons every player bought and sold again, and names the dearest buy", () => {
    const stats = tradeStats([
      t("start", false, 9_000_000, 1),
      t("a", true, 2_000_000, 1), t("a", false, 5_000_000, 3),
      t("b", true, 4_000_000, 2, "Kane"), t("b", false, 3_000_000, 6),
      t("c", true, 1_000_000, 2), t("c", false, 1_500_000, 12),
      t("kept", true, 1_000_000, 5),
    ]);
    expect(stats).toEqual({ trips: 3, won: 2, profit: 2_500_000, holdDays: 4, dearest: { name: "Kane", price: 4_000_000 } });
    expect(tradeLine(stats)).toBe("67 % mit Gewinn, +2,5 Mio. · meist 4 Tage gehalten");
  });

  it("has no line without a finished trade", () => {
    expect(tradeLine(tradeStats([t("a", true, 1_000_000, 1)]))).toBeUndefined();
  });
});
