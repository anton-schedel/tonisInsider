-- What a Kickbase league has shown of its managers so far (src/lib/leagueMoneyLoad.ts): every transfer and every
-- past matchday's elevens, as one JSON document per league. Read once, then only added to; shown only to a manager
-- Kickbase lets into that league.
CREATE TABLE league_money (
  league TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- The written outlook before a matchday (src/lib/leagueAnalysis.ts): one per league, manager and matchday, written
-- by a model from the page's own numbers; written once more when the matchday is near, then kept. text: its paragraphs as JSON.
CREATE TABLE league_analysis (
  league TEXT NOT NULL,
  manager TEXT NOT NULL,
  day INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (league, manager, day)
);
