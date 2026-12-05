-- The third kind of push notification (src/lib/push.ts): after the final whistle, the result and your players'
-- points. A phone or browser has it off until its owner turns it on.
ALTER TABLE push_devices ADD COLUMN results INTEGER NOT NULL DEFAULT 0;
ALTER TABLE push_web ADD COLUMN results INTEGER NOT NULL DEFAULT 0;
-- Matches already told about ("<home slug>:<away slug>:<kickoff>"): never twice.
CREATE TABLE push_results (
  match TEXT PRIMARY KEY,
  at TEXT NOT NULL
);
