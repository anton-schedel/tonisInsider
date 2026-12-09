import { describe, expect, it } from "vitest";
import { bestOfDays, ghostBuys, leagueMoney, marketProfits, mio, withBonuses, type LineupPlayer, type ManagerInput, type Transfer } from "./leagueMoney.ts";

const M = 1_000_000;
const now = Date.parse("2026-09-10T12:00:00Z");
const buy = (player: string, price: number, at: string, market = true): Transfer => ({ player, buy: true, price, at, market });
const sell = (player: string, price: number, at: string, market = true): Transfer => ({ player, buy: false, price, at, market });
const xi = (...points: number[]): LineupPlayer[] => points.map((p, i) => ({ id: `p${i}`, points: p, goals: 0 }));
const manager = (id: string, over: Partial<ManagerInput> = {}): ManagerInput => ({ id, name: id, teamValue: 0, transfers: [], days: {}, ...over });
const money = (managers: ManagerInput[], bestOfDay?: Record<number, string[]>) =>
  leagueMoney({ startBudget: 50 * M, created: "2026-09-01T10:00:00Z", managers, bestOfDay, now });
const reward = (row: { rewards: { label: string; count: number; amount: number }[] }, label: string) => row.rewards.find((r) => r.label.startsWith(label));

describe("marketProfits", () => {
  it("counts a player bought from and sold to Kickbase, not one traded with a manager or from the start", () => {
    expect(marketProfits([
      sell("start", 5 * M, "2026-09-01T10:00:00Z"),
      buy("a", 2 * M, "2026-09-02T10:00:00Z"), sell("a", 6 * M, "2026-09-05T10:00:00Z"),
      buy("b", 2 * M, "2026-09-02T10:00:00Z", false), sell("b", 9 * M, "2026-09-05T10:00:00Z"),
      buy("c", 2 * M, "2026-09-02T10:00:00Z"), sell("c", 9 * M, "2026-09-05T10:00:00Z", false),
    ])).toEqual([4 * M]);
  });

  it("takes each time he had the player by itself, in whatever order the transfers come", () => {
    expect(marketProfits([
      sell("a", 4 * M, "2026-09-08T10:00:00Z"), buy("a", 3 * M, "2026-09-06T10:00:00Z"),
      sell("a", 2 * M, "2026-09-03T10:00:00Z"), buy("a", M, "2026-09-02T10:00:00Z"),
    ])).toEqual([M, M]);
  });
});

describe("ghostBuys", () => {
  const list = [buy("gone", 50 * M, "2026-09-01T10:00:00Z"), buy("kept", 2 * M, "2026-09-02T10:00:00Z"), buy("sold", 3 * M, "2026-09-02T10:00:00Z"), sell("sold", 4 * M, "2026-09-03T10:00:00Z")];

  it("finds a buy whose player was never sold and isn't in the squad", () => {
    expect(ghostBuys(list, ["kept", "fromStart"])).toEqual([list[0]]);
  });

  it("gives its money back in the balance, only where the squad is known", () => {
    const [known, unknown] = money([manager("a", { transfers: list, squad: ["kept"] }), manager("b", { transfers: list })]);
    expect(known.undone).toBe(50 * M);
    expect(unknown.undone).toBe(0);
    expect(known.base - unknown.base).toBe(50 * M);
  });
});

describe("leagueMoney", () => {
  it("adds up the start, the transfers and 1,000 per point", () => {
    const [row] = money([manager("a", {
      transfers: [buy("x", 10 * M, "2026-09-02T10:00:00Z"), sell("y", 4 * M, "2026-09-01T10:00:00Z")],
      days: { 1: xi(100, 150, 49) },
    })]);
    expect(row.transfers).toBe(-6 * M);
    expect(row.points).toBe(299_000);
    // 100k for the first deal, and alone in the league he won the matchday (1 M).
    expect(row.base).toBe(50 * M - 6 * M + 299_000 + 100_000 + M);
  });

  it("pays a matchday's points step by step, and 500 points once", () => {
    const [row] = money([manager("a", { days: { 1: xi(190, 190, 190), 2: xi(199, 199, 199, 199, 199, 199), 3: xi(199, 199, 199, 199, 199, 199, 199, 199) } })]);
    // 570, 1194 and 1592 points: once 100k, two days over 1,000 (250k each), one of them over 1,500 (1M more).
    expect(reward(row, "Starke Spieltage")).toEqual({ label: "Starke Spieltage (ab 1.000 Punkten)", count: 2, amount: 100_000 + 2 * 250_000 + M });
  });

  it("pays a player's 200 and 300 points once per matchday, however many got there", () => {
    const [row] = money([manager("a", { days: { 1: xi(210, 250, 10), 2: xi(320, 205), 3: xi(199) } })]);
    expect(reward(row, "Spieler ab 200")).toMatchObject({ count: 2, amount: 100_000 + 600_000 });
  });

  it("gives a matchday to whoever had the most points, with the steps for 3 wins", () => {
    const rows = money([
      manager("a", { days: { 1: xi(300), 2: xi(300), 3: xi(300), 4: xi(100) } }),
      manager("b", { days: { 1: xi(200), 2: xi(200), 3: xi(200), 4: xi(150) } }),
    ]);
    expect(reward(rows[0], "Spieltagssiege")).toMatchObject({ count: 3, amount: 3 * M + 500_000 });
    expect(reward(rows[1], "Spieltagssiege")).toMatchObject({ count: 1, amount: M });
  });

  it("pays the most goals of a matchday from matchday 10 on", () => {
    const scorer = [{ id: "s", points: 50, goals: 2 }];
    const rows = money([manager("a", { days: { 9: scorer, 10: scorer } }), manager("b", { days: { 9: xi(60), 10: xi(60) } })]);
    expect(reward(rows[0], "Meiste Tore")).toMatchObject({ count: 1, amount: 250_000 });
    expect(reward(rows[1], "Meiste Tore")).toBeUndefined();
  });

  it("pays the matchday's best player to the manager who fielded him", () => {
    const rows = money([manager("a", { days: { 1: [{ id: "best", points: 90, goals: 0 }] } }), manager("b", { days: { 1: xi(80) } })], { 1: ["best"] });
    expect(reward(rows[0], "Bester Spieler")).toMatchObject({ count: 1, amount: M });
    expect(reward(rows[1], "Bester Spieler")).toBeUndefined();
  });

  it("pays transfer profits step by step (5 M pays the 3 M step too), and 1 M once", () => {
    const [row] = money([manager("a", { transfers: [
      buy("a", M, "2026-09-02T10:00:00Z"), sell("a", 7 * M, "2026-09-03T10:00:00Z"),
      buy("b", M, "2026-09-02T10:00:00Z"), sell("b", 4.5 * M, "2026-09-03T10:00:00Z"),
    ] })]);
    expect(reward(row, "Transfergewinne")).toMatchObject({ count: 2, amount: 100_000 + 2 * 250_000 + 500_000 });
  });

  it("pays the team value's steps, the league's size and the season's points", () => {
    const rows = money(Array.from({ length: 6 }, (_, i) => manager(`m${i}`, i ? {} : { teamValue: 210 * M, days: { 1: xi(600), 2: xi(600) } })));
    expect(reward(rows[0], "Teamwert")).toMatchObject({ count: 3, amount: 850_000 });
    expect(reward(rows[0], "Saisonpunkte")).toMatchObject({ count: 1, amount: 100_000 });
    expect(reward(rows[5], "Größe der Liga")).toMatchObject({ count: 2, amount: 2 * M });
  });

  it("counts the bonus days from a manager's first transfer, else from the league's start", () => {
    const rows = money([manager("early"), manager("late", { transfers: [sell("x", M, "2026-09-08T18:00:00Z")] })]);
    expect(rows.map((r) => r.bonusDays)).toEqual([10, 2]);
  });
});

describe("withBonuses", () => {
  const rows = money([manager("me"), manager("other", { teamValue: 100 * M })]);

  it("keeps your real balance and takes the others to collect as often as you", () => {
    // 10 days, 600k more than reckoned: 60k a day.
    const [me, other] = withBonuses(rows, { id: "me", cash: rows[0].base + 600_000 });
    expect(me).toMatchObject({ exact: true, cash: rows[0].base + 600_000, bonus: 600_000 });
    expect(other).toMatchObject({ exact: false, cash: rows[1].base + 600_000, bonus: 600_000 });
    expect(other).toMatchObject({ limit: -33 * M, room: other.cash + 33 * M });
  });

  it("never takes more than the full bonus a day, nor less than none", () => {
    expect(withBonuses(rows, { id: "me", cash: rows[0].base + 5 * M })[1].bonus).toBe(M);
    expect(withBonuses(rows, { id: "me", cash: rows[0].base - 5 * M })[1].bonus).toBe(0);
  });

  it("takes a bonus every day without your balance", () => {
    expect(withBonuses(rows).map((r) => [r.exact, r.bonus])).toEqual([[false, M], [false, M]]);
  });
});

describe("bestOfDays", () => {
  it("names each matchday's best player, both on a tie", () => {
    expect(bestOfDays({
      a: { games: [{ day: 1, points: 300 }, { day: 2, points: 10 }] },
      b: { games: [{ day: 1, points: 100 }, { day: 2, points: 250 }] },
      c: { games: [{ day: 2, points: 250 }] },
    })).toEqual({ 1: ["a"], 2: ["b", "c"] });
  });
});

describe("mio", () => {
  it("writes millions with one decimal, small amounts in thousands, and a real minus", () => {
    expect([12_345_678, -2_164_339, 350_000, -40_400, 0, 999_999].map(mio)).toEqual(["12,3 Mio.", "−2,2 Mio.", "350 Tsd.", "−40 Tsd.", "0 Tsd.", "1,0 Mio."]);
  });
});
