import * as cheerio from "cheerio";
import { alternativeNames, alternativesOf } from "../types.ts";
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseClubPage } from "./clubPage.ts";

const fx = (name: string) => readFileSync(join(import.meta.dirname, "..", "__fixtures__", name), "utf8");
const NOW = new Date("2026-10-07T09:00:00Z");
const BVB = { id: 14, slug: "borussia-dortmund", name: "Borussia Dortmund", crestUrl: "" };
const TSG = { id: 10, slug: "tsg-hoffenheim", name: "TSG Hoffenheim", crestUrl: "" };

describe("parseClubPage", () => {
  it("parses BVB's predicted XI line by line", () => {
    const l = parseClubPage(fx("club-bvb.html"), BVB, NOW);
    expect(l.lines.map((line) => line.map((p) => p.name))).toEqual([
      ["Kobel"],
      ["Gadou", "Anton", "N. Schlotterbeck"],
      ["Beier", "Veerman", "F. Nmecha", "Svensson"],
      ["Karetsas", "Guirassy", "Silva"],
    ]);
    expect(l.formation).toBe("3-4-3");
    expect(l.club).toEqual({ id: 14, slug: "borussia-dortmund", name: "Borussia Dortmund" });
    expect(l.updatedAt).toBe(NOW.toISOString());
  });

  it("reads the match: opponent, home/away, matchday, kickoff", () => {
    const l = parseClubPage(fx("club-bvb.html"), BVB, NOW);
    expect(l.opponent).toEqual({ name: "SV Werder Bremen", home: true });
    expect(l.matchday).toBe(5);
    expect(l.kickoff).toBe("2026-10-09T18:30:00.000Z");
  });

  it("reads where the lineup's comments hang (match and team ids)", () => {
    const l = parseClubPage(fx("club-bvb.html"), BVB, NOW);
    expect(l.comments).toEqual({ tmid: 185672, optauuid: "5efxhjkd45txyaef1hw8wwowk", teamid: 14 });
  });

  it("reads the whole squad with full names", () => {
    const l = parseClubPage(fx("club-bvb.html"), BVB, NOW);
    expect(l.squad).toHaveLength(30);
    expect(l.squad?.[0]).toEqual({ id: expect.any(Number), slug: "patrick-drewes", name: "Patrick Drewes" });
    expect(l.squad?.find((p) => p.slug === "waldemar-anton")?.name).toBe("Waldemar Anton");
  });

  it("marks doubtful players with label and alternative", () => {
    const l = parseClubPage(fx("club-bvb.html"), BVB, NOW);
    const schlotterbeck = l.lines[1][2];
    expect(schlotterbeck).toMatchObject({
      id: 20052, slug: "nico-schlotterbeck", status: "doubtful", statusLabel: "Angeschlagen",
      photoUrl: "https://cdn.ligainsider.de/images/player/team/minor/nico-schlotterbeck-dortmund-2627.jpg",
    });
    expect(schlotterbeck.alternative).toMatchObject({ id: 7791, name: "Bensebaini" });
    expect(l.lines[0][0]).toMatchObject({ name: "Kobel", status: "set", alternative: undefined });
  });

  it("reads every alternative of a spot: LigaInsider names up to three", () => {
    // The fixture has one alternative per spot: Conté's is put in twice more under other names, as the live page has it.
    const $ = cheerio.load(fx("club-tsg.html"));
    const column = $(".stadium_container_bg .player_position_column").filter((_, c) => $(c).children(".sub_child").length === 2).first();
    const second = column.children(".sub_child").eq(1);
    for (const [id, name] of [[111, "Zweiter"], [222, "Dritter"]] as const) {
      const more = second.clone();
      more.find(".player_name a").attr("href", `/zweiter-dritter_${id}/`).text(name);
      column.append(more);
    }
    const spot = parseClubPage($.html(), TSG, NOW).lines.flat().find((p) => p.moreAlternatives)!;
    expect(spot.alternative).toBeDefined();
    expect(spot.moreAlternatives?.map((a) => a.name)).toEqual(["Zweiter", "Dritter"]);
    expect(alternativesOf(spot)).toHaveLength(3);
    expect(alternativeNames(spot)).toBe(`${spot.alternative!.name}, Zweiter oder Dritter`);
  });

  it("keeps an alternative even when the player has no status icon", () => {
    const l = parseClubPage(fx("club-tsg.html"), TSG, NOW);
    expect(l.formation).toBe("4-4-2");
    const conte = l.lines[2][0];
    expect(conte.status).toBe("set");
    expect(conte.alternative?.name).toBe("Kramarić");
  });

  it("returns no lines for a page without a lineup (validation catches it)", () => {
    const l = parseClubPage("<html></html>", BVB, NOW);
    expect(l.lines).toEqual([]);
    expect(l.formation).toBe("");
  });
});

describe("parseClubPage during the match", () => {
  const LIVE = new Date("2026-10-09T18:40:00Z");
  it("reads opponent and kickoff from the match heading", () => {
    const l = parseClubPage(fx("club-live.html"), BVB, LIVE);
    expect(l.opponent).toEqual({ name: "SV Werder Bremen", home: true });
    expect(l.kickoff).toBe("2026-10-09T18:30:00.000Z");
    expect(l.lines.flat().length).toBe(11);
  });

  it("knows the away side", () => {
    const html = fx("club-live.html");
    const l = parseClubPage(html, { id: 2, slug: "sv-werder-bremen", name: "SV Werder Bremen", crestUrl: "" }, LIVE);
    expect(l.opponent).toEqual({ name: "Borussia Dortmund", home: false });
  });
});
