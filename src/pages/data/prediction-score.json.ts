import { lineups, state } from "../../lib/data.ts";
import { predictionScore } from "../../lib/predictionScore.ts";

/** How good LigaInsider's predicted elevens have been (src/lib/predictionScore.ts), for the app's Liga; written with each build. */
export function GET() {
  const score = predictionScore(state().predictions ?? []);
  const clubOf = new Map(lineups().map((l) => [l.club.slug, l.club]));
  return Response.json({
    lineups: score.lineups.length, average: score.average, perfect: score.perfect, days: score.days, alternatives: score.alternatives,
    players: score.players.map((p) => ({ ...p, club: clubOf.get(p.slug)?.name ?? p.slug })),
    clubs: score.clubs.map((c) => ({
      slug: c.slug, name: clubOf.get(c.slug)?.name ?? c.slug, crest: clubOf.get(c.slug)?.crest, average: c.average,
      lineups: c.lineups.map(({ matchday, opponent, hits, missed, instead }) => ({ matchday, opponent, hits, missed, instead })),
    })),
  });
}
