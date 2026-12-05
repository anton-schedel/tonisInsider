import type { D1 } from "cloudflare:workers";
import type { MyPlayer } from "./match.ts";
import { squadRows } from "./push.ts";

// The squad the push notifications go by (push_squad): kept whenever Mein Team loads, in the app or on the website,
// and only for an account with a phone or browser that asked for notifications.

const WATCHED = "(EXISTS (SELECT 1 FROM push_devices WHERE owner = ?1) OR EXISTS (SELECT 1 FROM push_web WHERE owner = ?1))";

export async function keepSquad(db: D1 | undefined, owner: string | undefined, players: MyPlayer[]): Promise<void> {
  const squad = squadRows(players);
  if (!db || !owner || !squad.length) return;
  if (!(await db.prepare(`SELECT 1 AS x WHERE ${WATCHED}`).bind(owner).first())) return;
  await db.batch([
    db.prepare("DELETE FROM push_squad WHERE owner = ?").bind(owner),
    ...squad.map((p) => db.prepare("INSERT OR IGNORE INTO push_squad (owner, name, club_id, li_id) VALUES (?, ?, ?, ?)").bind(owner, p.name, p.clubId, p.liId ?? null)),
  ]);
}

/** After a phone or browser was forgotten: a squad nobody is told about isn't kept. */
export async function forgetUnwatchedSquad(db: D1, owner: string): Promise<void> {
  await db.prepare(`DELETE FROM push_squad WHERE owner = ?1 AND NOT ${WATCHED}`).bind(owner).run();
}
