import { describe, expect, it } from "vitest";
import type { KbTransfer } from "./kickbase.ts";
import { advance, leagueNotes, leagueView, type LeagueApi, type LeagueManager, type LeagueState } from "./leagueMoneyLoad.ts";

/** A league of two on matchday `day`: "a" with `count` transfers (newest first), "b" with none. */
function league(count: number, day = 3, over = false) {
  const all: KbTransfer[] = Array.from({ length: count }, (_, i) => ({
    player: `p${i}`, buy: i % 2 === 0, price: 1000 + i, at: new Date(Date.UTC(2026, 8, 30) - i * 3600_000).toISOString(),
  }));
  const calls: string[] = [];
  const api: LeagueApi = {
    ranking: async () => ({ name: "Liga", day, managers: [{ id: "a", name: "A", teamValue: 100 }, { id: "b", name: "B", teamValue: 0 }] }),
    start: async () => (calls.push("start"), { startBudget: 50_000_000, joined: "2026-08-10T10:00:00Z" }),
    transfers: async (id, start) => (calls.push(`t:${id}:${start}`), id === "a" ? all.slice(start, start + 25) : []),
    lineup: async (id, d) => (calls.push(`l:${id}:${d}`), { players: id === "a" ? [{ id: "x", points: d * 10, goals: 0 }] : [], over: id === "a" && (d < day || over) }),
  };
  return { api, calls, all };
}

async function readAll(api: LeagueApi, budget: number, state?: LeagueState) {
  for (let step = 1; ; step++) {
    const r = await advance(state, api, budget);
    if (r.done) return { ...r, steps: step };
    expect(step).toBeLessThan(50);
    state = structuredClone(r.state);
  }
}

describe("advance", () => {
  it("reads a league over several steps, never more calls than allowed, and says how far it is", async () => {
    const { api, calls } = league(60);
    const first = await advance(undefined, api, 4);
    expect(first).toMatchObject({ done: false, changed: true });
    expect(first.progress).toBeLessThan(1);
    expect(calls.length).toBe(4);
    const end = await readAll(api, 6, first.state);
    expect(end.steps).toBeGreaterThan(1);
    expect(end.state.managers.a.transfers).toHaveLength(60);
    expect(end.state.managers.a).toMatchObject({ complete: true, days: { 1: [{ id: "x", points: 10, goals: 0 }], 2: [{ points: 20 }] } });
    expect(end.state.managers.b).toMatchObject({ complete: true, transfers: [], days: { 1: [], 2: [] } });
  });

  it("asks only for what is new once a league is read", async () => {
    const { api, calls, all } = league(30);
    const { state } = await readAll(api, 40);
    calls.length = 0;
    all.unshift({ player: "new", buy: true, price: 5, at: "2026-10-01T10:00:00Z", other: "B" });
    const again = await advance(state, api, 40);
    expect(again).toMatchObject({ done: true, changed: true });
    expect(calls.sort()).toEqual(["l:a:3", "l:b:3", "t:a:0", "t:b:0"]);
    expect(again.state.managers.a.transfers).toHaveLength(31);
    expect(again.state.managers.a.transfers.at(-1)).toEqual({ player: "new", buy: true, price: 5, at: "2026-10-01T10:00:00Z", market: false });
    expect((await advance(again.state, api, 40)).changed).toBe(false);
  });

  it("counts the running matchday only once every eleven has played", async () => {
    expect((await readAll(league(0, 3, false).api, 40)).current).toBeUndefined();
    expect((await readAll(league(0, 3, true).api, 40)).current).toEqual({ a: [{ id: "x", points: 30, goals: 0 }], b: [] });
  });
});

describe("leagueView", () => {
  it("reckons the balances with the running matchday when it is over, your own from Kickbase", async () => {
    const step = await readAll(league(0, 3, true).api, 40);
    const now = Date.parse("2026-08-19T12:00:00Z");
    const view = leagueView(step, { id: "b", cash: 51_000_000 }, { x: { games: [{ day: 3, points: 30 }] } }, now);
    expect(view).toMatchObject({ name: "Liga", day: 3 });
    const a = view.managers.find((m) => m.id === "a")!, b = view.managers.find((m) => m.id === "b")!;
    expect(b).toMatchObject({ me: true, exact: true, cash: 51_000_000 });
    // 60 points, three matchdays won (3.5 M), the best player once (1 M), and b's bonuses (1 M in 10 days).
    expect(a).toMatchObject({ me: false, exact: false, points: 60_000, cash: 50_000_000 + 60_000 + 3_500_000 + 1_000_000 + 1_000_000 });
    expect(leagueView({ ...step, current: undefined }, { id: "b" }, undefined, now).day).toBe(2);
    // b never had a team: listed after the active managers.
    expect(view.managers.map((m) => [m.id, m.active])).toEqual([["a", true], ["b", false]]);
  });
});

describe("leagueNotes", () => {
  const m = (name: string, cash: number, room: number, over: Partial<LeagueManager> = {}) =>
    ({ name, cash, room, me: false, active: true, ...over }) as LeagueManager;

  it("names who is below zero, who can outbid you and who has the least room", () => {
    expect(leagueNotes([
      m("Du", -2_200_000, 93_000_000, { me: true }), m("Paule", 16_800_000, 105_000_000),
      m("David", -52_400_000, 27_000_000), m("Admin", 150_000_000, 150_000_000, { active: false }),
    ])).toEqual([
      "Im Minus: David (−52,4 Mio.) und du (−2,2 Mio.). Wer zum Anpfiff im Minus ist, bekommt keine Punkte.",
      "Mehr als du (93,0 Mio.) kann bieten: Paule (105,0 Mio.).",
      "Den kleinsten Spielraum hat David (noch 27,0 Mio.).",
    ]);
  });

  it("says when nobody can outbid you, and nothing about a minus nobody is in", () => {
    expect(leagueNotes([m("Du", 5_000_000, 90_000_000, { me: true }), m("Paule", 1_000_000, 40_000_000)])).toEqual(["Niemand kann mehr bieten als du (90,0 Mio.)."]);
  });
});
