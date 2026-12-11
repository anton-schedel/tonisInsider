// How good LigaInsider's predicted elevens are: each one as it was saved before the matchday's first kickoff
// (scraper/predictions.ts) against the eleven LigaInsider itself reported as confirmed for that game.
import { alternativesOf } from "../../scraper/types.ts";
import type { SavedPrediction } from "../../scraper/predictions.ts";
import { normalize } from "./match.ts";

/** One club's prediction for one matchday against who started. */
export type ScoredLineup = {
  matchday: number;
  slug: string;
  opponent?: string;
  hits: number;
  /** Predicted, but not in the eleven; and who started in their place. */
  missed: string[];
  instead: string[];
};

export type ClubScore = { slug: string; lineups: ScoredLineup[]; average: number };

/** One player over the scored matchdays. id: LigaInsider's, known for whoever was predicted at least once. */
export type PlayerScore = {
  slug: string;
  id?: number;
  name: string;
  /** How often he was in the predicted eleven, and how often he then started. */
  expected: number;
  started: number;
  /** How often he started without being predicted. */
  surprise: number;
  /** How often he was predicted with an alternative named for his place, and how often he then started. */
  doubted: number;
  doubtedStarted: number;
  /** How often he was the alternative named for someone's place, and how often he then started. */
  backup: number;
  backupStarted: number;
};

/**
 * How the prediction did with one player so far, for beside his name where he is in doubt: "Bisher: als
 * Alternative 2 von 2 mal gespielt". Only where it came differently than LigaInsider had it: a player who was
 * predicted and played, or was named as an alternative and stayed out, has nothing to say.
 */
export function playerRecord(p: PlayerScore): string | undefined {
  const doubtedOut = p.doubted - p.doubtedStarted;
  const missedFirm = p.expected - p.started - doubtedOut;
  const surpriseUnnamed = p.surprise - p.backupStarted;
  const parts = [
    p.backupStarted > 0 ? `als Alternative ${p.backupStarted} von ${p.backup} mal gespielt` : "",
    surpriseUnnamed > 0 ? `ungenannt ${surpriseUnnamed} mal gespielt` : "",
    doubtedOut > 0 ? `mit Alternative erwartet ${doubtedOut} von ${p.doubted} mal nicht gespielt` : "",
    missedFirm > 0 ? `fest erwartet ${missedFirm} mal nicht gespielt` : "",
  ].filter(Boolean);
  return parts.length ? `Bisher: ${parts.join(", ")}` : undefined;
}

/** A player of the manager's own Kickbase squad: his club, his Kickbase name, and LigaInsider's id where it is known. */
export type OwnPlayer = { club: string; name: string; id?: number };

/** Where Liga keeps your squad for this visit (sessionStorage), for the accuracy page to mark your players. */
export const OWN_KEY = "ti-liga-own";

/** From this many times on a player is named as one the prediction keeps getting wrong. */
export const NOTABLE = 2;

/** Whether a scored player is one of the manager's own (same club; LigaInsider's id, or one name is the other's first or last part). */
export function isOwn(player: Pick<PlayerScore, "slug" | "id" | "name">, own: OwnPlayer[]): boolean {
  const name = normalize(player.name);
  return own.some((o) => {
    if (o.club !== player.slug) return false;
    if (o.id !== undefined && o.id === player.id) return true;
    const mine = normalize(o.name);
    // "S. El Mala" is Kickbase's "El Mala"; "Fernandes" its "Heuer Fernandes", "Sambi" its "Sambi Lokonga".
    return mine === name || name.endsWith(` ${mine}`) || mine.endsWith(` ${name}`) || mine.startsWith(`${name} `);
  });
}

export type PredictionScore = {
  lineups: ScoredLineup[];
  /** Starters predicted right per eleven, on average. */
  average: number;
  /** Elevens with all eleven right. */
  perfect: number;
  /** Newest first. */
  days: { matchday: number; lineups: number; average: number }[];
  /** Best predicted first. */
  clubs: ClubScore[];
  /** Predicted starters LigaInsider named an alternative for: who started. */
  alternatives: { named: number; first: number; alternative: number; neither: number };
  /** Everyone who was predicted or started, by club and name. */
  players: PlayerScore[];
  /** Predicted and then not in the eleven, NOTABLE times or more; and started without being predicted that often. Most often first. */
  missed: PlayerScore[];
  surprises: PlayerScore[];
};

const ELEVEN = 11;
const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);

/** "Kobel – Ryerson, Anton, …" as its names; undefined unless it is a whole eleven. */
export function confirmedNames(text: string): string[] | undefined {
  const names = text.split(/\s*[–,]\s*/).map((n) => n.trim()).filter(Boolean);
  return names.length === ELEVEN ? names : undefined;
}

/** Every saved prediction with a confirmed eleven, scored. Lineups without one (or not eleven names) are left out. */
export function predictionScore(predictions: SavedPrediction[]): PredictionScore {
  const lineups: ScoredLineup[] = [];
  const alternatives = { named: 0, first: 0, alternative: 0, neither: 0 };
  const byPlayer = new Map<string, PlayerScore>();
  const player = (slug: string, name: string) => {
    const key = `${slug}:${name}`;
    if (!byPlayer.has(key)) byPlayer.set(key, { slug, name, expected: 0, started: 0, surprise: 0, doubted: 0, doubtedStarted: 0, backup: 0, backupStarted: 0 });
    return byPlayer.get(key)!;
  };
  for (const p of predictions) {
    for (const [slug, club] of Object.entries(p.clubs)) {
      const names = club.confirmed && confirmedNames(club.confirmed);
      if (!names || club.xi.length !== ELEVEN) continue;
      const started = new Set(names);
      const predicted = new Set(club.xi.map((x) => x.name));
      for (const x of club.xi) {
        const one = player(slug, x.name);
        one.id = x.id;
        one.expected++;
        if (started.has(x.name)) one.started++;
      }
      for (const n of names) if (!predicted.has(n)) player(slug, n).surprise++;
      const backups = new Set<string>();
      for (const x of club.xi) {
        // Everyone named for his spot (LigaInsider names up to three).
        const others = alternativesOf(x);
        if (!others.length) continue;
        const one = player(slug, x.name);
        one.doubted++;
        if (started.has(x.name)) one.doubtedStarted++;
        for (const a of others) {
          // Once per eleven, though LigaInsider may name the same man for two spots.
          if (backups.has(a.name)) continue;
          backups.add(a.name);
          const other = player(slug, a.name);
          other.id ??= a.id;
          other.backup++;
          // Counted only where he wasn't himself predicted elsewhere in this eleven.
          if (started.has(a.name) && !predicted.has(a.name)) other.backupStarted++;
        }
        alternatives.named++;
        if (started.has(x.name)) alternatives.first++;
        else if (others.some((a) => started.has(a.name))) alternatives.alternative++;
        else alternatives.neither++;
      }
      const missed = club.xi.filter((x) => !started.has(x.name)).map((x) => x.name);
      lineups.push({
        matchday: p.matchday, slug, ...(club.opponent ? { opponent: club.opponent } : {}),
        hits: ELEVEN - missed.length, missed, instead: names.filter((n) => !predicted.has(n)),
      });
    }
  }
  const group = <K>(key: (l: ScoredLineup) => K) => {
    const groups = new Map<K, ScoredLineup[]>();
    for (const l of lineups) groups.set(key(l), [...(groups.get(key(l)) ?? []), l]);
    return [...groups];
  };
  const players = [...byPlayer.values()];
  const most = (count: (p: PlayerScore) => number) =>
    players.filter((p) => count(p) >= NOTABLE).sort((a, b) => count(b) - count(a) || a.name.localeCompare(b.name));
  return {
    players, missed: most((p) => p.expected - p.started), surprises: most((p) => p.surprise),
    lineups,
    average: mean(lineups.map((l) => l.hits)),
    perfect: lineups.filter((l) => l.hits === ELEVEN).length,
    days: group((l) => l.matchday).map(([matchday, list]) => ({ matchday, lineups: list.length, average: mean(list.map((l) => l.hits)) }))
      .sort((a, b) => b.matchday - a.matchday),
    clubs: group((l) => l.slug).map(([slug, list]) => ({ slug, lineups: list.sort((a, b) => b.matchday - a.matchday), average: mean(list.map((l) => l.hits)) }))
      .sort((a, b) => b.average - a.average || a.slug.localeCompare(b.slug)),
    alternatives,
  };
}

/** "9,8" */
export const oneDecimal = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
