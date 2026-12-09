import { describe, expect, it } from "vitest";
import { analysisPrompt, analysisText } from "./leagueAnalysis.ts";
import type { LeagueManager } from "./leagueMoneyLoad.ts";

const m = (id: string, over: Partial<LeagueManager> = {}) =>
  ({ id, name: id, cash: 1_000_000, room: 50_000_000, me: false, active: true, ...over }) as LeagueManager;

describe("analysisPrompt", () => {
  it("gives the model you, your rivals with their gaps and habits, and the other bidders", () => {
    const { system, user } = analysisPrompt({
      day: 13,
      managers: [
        m("me", { me: true, place: 2, seasonPoints: 12832, cash: -2_164_339, room: 92_960_000 }),
        m("David", { cash: -2_380_000, room: 77_020_000, bids: { text: "Glatte Gebote.", tip: "Ein paar Euro mehr." } }),
        m("Paule", { room: 105_040_000 }), m("Idle", { active: false }),
      ],
      rivals: [{ id: "David", name: "David", place: 3, gap: -430, out: [{ name: "Minjae", reason: "verletzt" }], doubtful: [], looked: 11 }],
      far: "Kev auf Platz 1 ist 1.677 Punkte weg.",
      mine: { out: [], doubtful: [{ name: "Anton", reason: "fraglich" }] },
    });
    expect(system).toContain("keine Namen, Zahlen oder Gründe");
    expect(JSON.parse(user)).toEqual({
      spieltag: 13,
      du: { platz: 2, punkte: 12832, kontoMio: -2.2, kannBietenMio: 93, fehlen: [], fraglich: [{ name: "Anton", reason: "fraglich" }] },
      konkurrenten: [{ name: "David", platz: 3, punkteAbstand: -430, fehlen: [{ name: "Minjae", reason: "verletzt" }], fraglich: [], kontoMio: -2.4, kannBietenMio: 77, gebote: "Glatte Gebote.", tipp: "Ein paar Euro mehr." }],
      ausserReichweite: "Kev auf Platz 1 ist 1.677 Punkte weg.",
      andereBieter: [{ name: "Paule", kontoMio: 1, kannBietenMio: 105 }],
    });
  });
});

describe("analysisText", () => {
  it("splits the answer into paragraphs and drops markdown", () => {
    expect(analysisText("**David** ist geschwächt:\nMinjae fehlt.\n\n\n- Auf dem Markt reicht eine runde Zahl.\n")).toEqual(["David ist geschwächt: Minjae fehlt.", "Auf dem Markt reicht eine runde Zahl."]);
  });
});
