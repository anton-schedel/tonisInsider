-- Push notifications for the iOS app (src/lib/push.ts).
-- A phone that wants them: its APNs token, whose it is (the same hash as the scout list's owner, never a name), which
-- kinds it wants, and whether the token is from a development build (Apple's sandbox) or a TestFlight / App Store one.
CREATE TABLE push_devices (
  token TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  sandbox INTEGER NOT NULL DEFAULT 0,
  news INTEGER NOT NULL DEFAULT 1,
  lineups INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE INDEX push_devices_owner ON push_devices (owner);
-- The owner's Kickbase squad as Mein Team last saw it: the name, the club (LigaInsider's id) and, when he is in the
-- club's predicted lineup, his LigaInsider id. Only kept for owners with a phone above.
CREATE TABLE push_squad (
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  club_id INTEGER NOT NULL,
  li_id INTEGER,
  PRIMARY KEY (owner, name, club_id)
);
-- Posts already notified about (or already there when the notifications started): never twice.
CREATE TABLE push_sent (
  article_id INTEGER PRIMARY KEY,
  at TEXT NOT NULL
);
