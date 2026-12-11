import { fold } from "./format.ts";
import { alternativeNames, alternativesOf } from "../../scraper/types.ts";
import type { Article, Lineup, LineupPlayer, Ref } from "../../scraper/types.ts";
import type { KbPlayer, KbSub, KbTeam } from "./kickbase.ts";
import type { ClubSub } from "./livePoints.ts";

/**
 * contested: in the predicted XI, but LigaInsider names an alternative for the spot.
 * confirmed: in the XI LigaInsider confirmed shortly before kickoff.
 */
export type StartStatus = "confirmed" | "start" | "contested" | "doubtful" | "alternative" | "bench" | "unknown";

export type MyPlayer = {
  kickbase: KbPlayer;
  club?: Lineup["club"];
  lineup?: Lineup;
  ligainsider?: Ref & { photo?: string };
  status: StartStatus;
  statusLabel?: string;
  /** The alternative LigaInsider names for this starter's spot. */
  rival?: string;
};

/** Lowercase, strip accents, ß → ss, keep only a–z, 0–9 and single spaces. */
export function normalize(s: string): string {
  // fold: accents off, and the letters NFD doesn't split (ø, æ, ł, đ …) mapped, so Kickbase's "Rönnow" is
  // LigaInsider's "Rønnow".
  return fold(s)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Starters of a confirmed eleven (LigaInsider's "Aufstellung von …" before kickoff) are certain: no longer
 * doubtful or contested. `confirmed`: LigaInsider's ids of the clubs whose eleven is out (lineupNews.ts).
 */
export function confirmStarters(players: MyPlayer[], confirmed: Set<number>): MyPlayer[] {
  return players.map((p) =>
    p.lineup && confirmed.has(p.lineup.club.id) && (p.status === "start" || p.status === "contested" || p.status === "doubtful")
      ? { ...p, status: "confirmed" as const, statusLabel: undefined, rival: undefined }
      : p);
}

/** Kickbase short names that are not contained in LigaInsider's full club name. Keys are normalised. */
const CLUB_ALIASES: Record<string, string> = {
  "m gladbach": "borussia-moenchengladbach",
  hamburg: "hamburger-sv",
  hsv: "hamburger-sv",
};

function containsWords(haystack: string, needle: string): boolean {
  return ` ${haystack} `.includes(` ${needle} `);
}

/** Kickbase team id → LigaInsider lineup (via club). Teams that map to zero or several clubs are left out. */
export function mapClubs(table: KbTeam[], lineups: Lineup[]): Map<string, Lineup> {
  const map = new Map<string, Lineup>();
  for (const team of table) {
    const key = normalize(team.name);
    const alias = CLUB_ALIASES[key];
    const hits = alias
      ? lineups.filter((l) => l.club.slug === alias)
      : lineups.filter((l) => containsWords(normalize(l.club.name), key));
    if (hits.length === 1) map.set(team.id, hits[0]);
  }
  return map;
}

function lastWord(s: string): string {
  return s.split(" ").pop() ?? "";
}

/** Surname-based: never matches a first name ("Can" must not match "can-uzun"). */
export function nameMatches(kickbaseName: string, candidate: Ref): boolean {
  const kb = normalize(kickbaseName);
  const name = normalize(candidate.name);
  if (kb === name || kb === lastWord(name)) return true;
  return ` ${candidate.slug.split("-").join(" ")}`.endsWith(` ${kb}`);
}

/**
 * Matches one Kickbase player against a club's predicted lineup and derives the start status.
 * `roster` (all Kickbase names at that club) guards against same-surname teammates outside the lineup.
 */
export function matchPlayer(p: KbPlayer, lineup: Lineup | undefined, roster?: string[]): MyPlayer {
  if (!lineup) return { kickbase: p, status: "unknown" };
  const surname = lastWord(normalize(p.name));
  if (roster && roster.filter((n) => lastWord(normalize(n)) === surname).length > 1) {
    return { kickbase: p, club: lineup.club, lineup, status: "unknown" };
  }
  const starters: LineupPlayer[] = lineup.lines.flat();
  const alternatives = starters.flatMap((s) => alternativesOf(s));
  const starterHits = starters.filter((s) => nameMatches(p.name, s));
  const altHits = alternatives.filter((a) => nameMatches(p.name, a));
  const base = { kickbase: p, club: lineup.club, lineup };
  if (starterHits.length + altHits.length > 1) return { ...base, status: "unknown" };
  const s = starterHits[0];
  if (s) {
    return {
      ...base,
      ligainsider: { id: s.id, slug: s.slug, name: s.name, photo: s.photo },
      status: s.status === "doubtful" ? "doubtful" : s.alternative ? "contested" : "start",
      statusLabel: s.statusLabel,
      ...(s.alternative ? { rival: alternativeNames(s) } : {}),
    };
  }
  const a = altHits[0];
  if (a) return { ...base, ligainsider: { id: a.id, slug: a.slug, name: a.name, photo: a.photo }, status: "alternative" };
  return { ...base, status: "bench" };
}

export function matchSquad(squad: KbPlayer[], clubs: Map<string, Lineup>, rosters?: Map<string, string[]>): MyPlayer[] {
  return squad.map((p) => matchPlayer(p, clubs.get(p.teamId), rosters?.get(p.teamId)));
}

/** A Kickbase XI as pitch lines (goalkeeper first, attack last; empty lines left out) and its formation. */
export function pitchLines(players: MyPlayer[]): { lines: MyPlayer[][]; formation: string } {
  const by = (pos: number) => players.filter((p) => p.kickbase.position === pos);
  return {
    lines: [1, 2, 3, 4].map(by).filter((l) => l.length > 0),
    formation: [2, 3, 4].map((pos) => by(pos).length).join("-"),
  };
}

/**
 * The LigaInsider player behind a squad player outside the predicted lineup (injured, on the bench), found among
 * the players his club's articles are about. Same surname rule as the lineup; two candidates → none.
 */
export function articlePlayer(p: MyPlayer, articles: Pick<Article, "club" | "player">[]): Ref | undefined {
  if (p.ligainsider || p.status !== "bench" || !p.club) return p.ligainsider;
  const hits = new Map<number, Ref>();
  for (const a of articles) {
    if (a.player && a.club?.id === p.club.id && nameMatches(p.kickbase.name, a.player)) hits.set(a.player.id, a.player);
  }
  return hits.size === 1 ? [...hits.values()][0] : undefined;
}

/**
 * Kickbase points (and Kickbase ids) for LigaInsider's lineup players, starters and alternatives, by LigaInsider
 * id. Matched by surname like the squad; a Kickbase name that fits two of them, or two Kickbase players that fit
 * one, is left out.
 */
export function pointsByLigaInsiderId(
  lineup: Lineup,
  kb: { id?: string; name: string; points?: number }[],
): { points: Record<number, number>; ids: Record<number, string> } {
  const points: Record<number, number> = {};
  const ids: Record<number, string> = {};
  const refs = lineup.lines.flat().flatMap((p) => [p, ...alternativesOf(p)]);
  for (const ref of refs) {
    const hits = kb.filter((k) => nameMatches(k.name, ref));
    if (hits.length !== 1 || refs.filter((r) => nameMatches(hits[0].name, r)).length > 1) continue;
    if (hits[0].points !== undefined) points[ref.id] = hits[0].points;
    if (hits[0].id) ids[ref.id] = hits[0].id;
  }
  return { points, ids };
}

/** Who actually played in one pitch slot, from kickoff on (by the LigaInsider id of the predicted starter). */
export type SlotPlay = {
  /** The predicted starter, or his alternative if it was him who started. */
  show: "main" | "alt";
  /** Came on for the one shown. */
  sub?: { kb: string; name: string; photo?: string; minute: number; points?: number };
};

/**
 * Kickbase's starting eleven and substitutions on LigaInsider's predicted lineup: per slot, whether the
 * predicted starter or his alternative started, and who replaced him (if anyone). Names matched by surname.
 */
/** Every substitution of a club (its own from matchDetails), by minute, with the points of the one who came on. */
export function clubSubs(subs: KbSub[], points: { id: string; points?: number }[]): ClubSub[] {
  return [...subs].sort((a, b) => a.minute - b.minute).map((s) => {
    const p = points.find((x) => x.id === s.inId)?.points;
    return { kb: s.inId, name: s.inName, ...(s.inPhoto ? { photo: s.inPhoto } : {}), minute: s.minute, out: s.outName, ...(p !== undefined ? { points: p } : {}) };
  });
}

export function slotPlays(
  lineup: Lineup,
  starters: string[],
  subs: { minute: number; inId: string; inName: string; inPhoto?: string; outName: string }[],
  points: { id: string; points?: number }[] = [],
): Record<number, SlotPlay> {
  const out: Record<number, SlotPlay> = {};
  const started = (ref: Ref) => starters.some((n) => nameMatches(n, ref));
  for (const p of lineup.lines.flat()) {
    // Only the first alternative has a face on the pitch to turn to.
    const show: SlotPlay["show"] = !started(p) && p.alternative && started(p.alternative) ? "alt" : "main";
    const shown = show === "alt" ? p.alternative! : p;
    const sub = subs.find((x) => nameMatches(x.outName, shown));
    out[p.id] = {
      show,
      ...(sub ? {
        sub: {
          kb: sub.inId, name: sub.inName, minute: sub.minute,
          ...(sub.inPhoto ? { photo: sub.inPhoto } : {}),
          ...(points.find((x) => x.id === sub.inId)?.points !== undefined ? { points: points.find((x) => x.id === sub.inId)!.points } : {}),
        },
      } : {}),
    };
  }
  return out;
}
