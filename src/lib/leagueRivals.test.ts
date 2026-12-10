import { describe, expect, it } from "vitest";
import type { KbSquadPlayer } from "./kickbase.ts";
import type { MyPlayer, StartStatus } from "./match.ts";
import { contenders, matchupLine, rivalGaps, versus } from "./leagueRivals.ts";

const row = (id: string, seasonPoints: number | undefined, over: { me?: boolean; active?: boolean; place?: number } = {}) => ({ id, name: id.toUpperCase(), seasonPoints, me: false, active: true, ...over });
const ids = (r: { rivals: { id: string }[] }) => r.rivals.map((m) => m.id);

describe("contenders", () => {
  // 10 matchdays, 10,000 points: 750 points are in reach.
  it("takes who is close in points, not who is next in the table", () => {
    const r = contenders([row("lead", 12_000, { place: 1 }), row("me", 10_000, { me: true }), row("c", 9600), row("d", 9300), row("e", 8000)], 10);
    expect(ids(r)).toEqual(["c", "d"]);
    expect(r.far).toBe("LEAD auf Platz 1 ist 2.000 Punkte weg.");
  });

  it("takes at most the four closest, listed from the top, and skips idle accounts", () => {
    const r = contenders([row("a", 10_700), row("b", 10_500), row("me", 10_000, { me: true }), row("c", 9900), row("d", 9800), row("e", 9700), row("idle", 9990, { active: false })], 10);
    expect(ids(r)).toEqual(["b", "c", "d", "e"]);
    expect(r.far).toBeUndefined();
  });

  it("falls back to the nearest on each side when nobody is in reach, and to nobody without you", () => {
    expect(ids(contenders([row("a", 20_000), row("me", 10_000, { me: true }), row("b", 5000), row("c", 4000)], 10))).toEqual(["a", "b"]);
    expect(contenders([row("a", 40), row("b", 30)], 10)).toEqual({ rivals: [] });
  });
});

describe("rivalGaps", () => {
  const player = (name: string, average: number, fitness = 0): KbSquadPlayer => ({ id: name, name, teamId: "1", position: 3, average, fitness });
  const li = (status: StartStatus, statusLabel?: string) => ({ status, statusLabel }) as MyPlayer;

  it("sums what the eleven is expected to get: a player in doubt half (plus a substitute's share), one who is out not at all", () => {
    const players = [player("Out", 200, 8), ...["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"].map((n, i) => player(n, 100 - i))];
    const squad = [li("start"), li("bench"), ...players.slice(2).map(() => li("start"))];
    // 9 set players at 100, one in doubt (50 + 12.5), one out.
    expect(rivalGaps(players, squad, players.map((p) => p.id), [], undefined, () => 100).expected).toBe(960);
    expect(rivalGaps(players, squad, players.map((p) => p.id)).expected).toBeUndefined();
  });

  it("fills the place of a player he has sold since with the best he has left who is fit and expected to start", () => {
    const players = [...["A", "B", "C", "D", "E", "F", "G", "H", "I"].map((n, i) => player(n, 100 - i)), player("Hurt", 300, 1), player("New", 250), player("Second", 240), player("Third", 20)];
    const squad = players.map((p) => li(p.name === "New" ? "bench" : "start"));
    // Two of his last eleven are gone ("X", "Y"): Second and Third step in; the injured one and the one who
    // isn't expected to start don't.
    const gaps = rivalGaps(players, squad, ["A", "B", "C", "D", "E", "F", "G", "H", "I", "X", "Y"], [], undefined, (p) => (p.name === "Third" ? 1000 : 0));
    expect(gaps).toMatchObject({ looked: 11, out: [], doubtful: [], expected: 1000 });
  });

  it("gives a player in doubt his track record, where there is one", () => {
    const players = ["A", "B", "C", "D", "E", "F", "G"].map((n, i) => player(n, 100 - i));
    const squad = [li("alternative"), li("bench"), ...players.slice(2).map(() => li("start"))];
    const gaps = rivalGaps(players, squad, players.map((p) => p.id), [], (p) => (p === squad[0] ? "Bisher: als Alternative 2 von 2 mal gespielt" : undefined));
    expect(gaps.doubtful).toEqual([
      { name: "A", reason: "nur Alternative", record: "Bisher: als Alternative 2 von 2 mal gespielt" },
      { name: "B", reason: "nicht in der erwarteten Startelf" },
    ]);
  });

  it("names who of his eleven is out or in doubt, the best first", () => {
    const players = [player("Fit", 150), player("Kane", 200, 1), player("Bank", 120), player("Frage", 90), player("Knock", 80, 2), player("Reserve", 300, 1), player("A", 10), player("B", 10)];
    const squad = [li("start"), li("start"), li("bench"), li("doubtful", "Muskelprobleme"), li("start"), li("bench"), li("start"), li("start")];
    // Reserve isn't in his eleven: not looked at, whatever his points.
    expect(rivalGaps(players, squad, ["Fit", "Kane", "Bank", "Frage", "Knock", "A", "B"])).toEqual({
      out: [{ name: "Kane", reason: "verletzt" }],
      doubtful: [{ name: "Bank", reason: "nicht in der erwarteten Startelf" }, { name: "Frage", reason: "Muskelprobleme" }, { name: "Knock", reason: "angeschlagen" }],
      looked: 7,
    });
  });

  it("reckons how his eleven's games look, from seven players with odds on", () => {
    const players = Array.from({ length: 8 }, (_, i) => player(`p${i}`, 100 - i));
    const squad = players.map(() => li("start"));
    const ids = players.map((p) => p.id);
    expect(rivalGaps(players, squad, ids, [70, 60, 55, 40, 30, 30, 20, undefined]).matchups).toEqual({ win: 44, favourites: 3, players: 7 });
    expect(rivalGaps(players, squad, ids, [70, 60, 55, 40, 30, 30]).matchups).toBeUndefined();
    expect([versus({ win: 50, favourites: 4, players: 11 }, { win: 45, favourites: 3, players: 11 }), versus({ win: 40, favourites: 4, players: 11 }, { win: 45, favourites: 3, players: 11 }), versus({ win: 46, favourites: 4, players: 11 }, { win: 45, favourites: 3, players: 11 }), versus(undefined, { win: 45, favourites: 3, players: 11 })])
      .toEqual(["leichter", "schwerer", "ähnlich", undefined]);
    const m = { win: 44, favourites: 3, players: 11 };
    expect([matchupLine(m, "schwerer"), matchupLine(m, "ähnlich"), matchupLine(m, undefined, true)]).toEqual([
      "Spiele: Ø 44 % Siegchance, 3 von 11 bei Favoriten, schwerer als deine.",
      "Spiele: Ø 44 % Siegchance, 3 von 11 bei Favoriten, ähnlich wie deine.",
      "Deine Spiele: Ø 44 % Siegchance, 3 von 11 bei Favoriten.",
    ]);
  });

  it("looks at his best players by points per game without an eleven", () => {
    const players = Array.from({ length: 13 }, (_, i) => player(`p${i}`, 100 - i, i === 12 ? 1 : i === 0 ? 8 : 0));
    const gaps = rivalGaps(players, players.map(() => li("unknown")), undefined);
    expect(gaps).toEqual({ out: [{ name: "p0", reason: "gesperrt" }], doubtful: [], looked: 11 });
  });
});
