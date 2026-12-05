-- Push notifications in the browser (src/lib/webPush.ts): a browser that wants them. Like push_devices, with the
-- browser's push service address and the two keys messages for it are encrypted with; origin is our own site as
-- that browser sees it (the sender names it to the push service).
CREATE TABLE push_web (
  endpoint TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  origin TEXT NOT NULL,
  news INTEGER NOT NULL DEFAULT 1,
  lineups INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE INDEX push_web_owner ON push_web (owner);
