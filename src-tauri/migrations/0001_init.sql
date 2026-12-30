-- Зал підрахунку: схема світу, версія 1.
-- Файл виконується в одній транзакції; PRAGMA user_version виставляє Rust після успіху.
-- application_id = 0x5A454E31 ("ZEN1") — ознака, що це файл світу Зенляндії.
PRAGMA application_id = 1514491441;

-- Службові значення файлу (назва світу, дата створення, ідентифікатор сіда).
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

-- Налаштування світу, що не є правилами держави (наприклад, viewBox карти).
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Усі зображення світу живуть у файлі світу: портрети, прапори, картинки новин.
CREATE TABLE assets (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('person', 'flag', 'news', 'map', 'other')),
  mime       TEXT NOT NULL,
  bytes      BLOB NOT NULL,
  sha256     TEXT,
  origin     TEXT,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE people (
  id                   TEXT PRIMARY KEY,
  name                 TEXT NOT NULL CHECK (length(trim(name)) > 0),
  photo_asset_id       TEXT REFERENCES assets (id) ON DELETE SET NULL,
  large_photo_asset_id TEXT REFERENCES assets (id) ON DELETE SET NULL,
  sort_order           INTEGER NOT NULL DEFAULT 0,
  created_at           INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE parties (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
  leader_id     TEXT REFERENCES people (id) ON DELETE SET NULL,
  color         TEXT NOT NULL CHECK (color GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'),
  flag_asset_id TEXT REFERENCES assets (id) ON DELETE SET NULL,
  economic      REAL NOT NULL CHECK (economic BETWEEN -10 AND 10),
  social        REAL NOT NULL CHECK (social BETWEEN -10 AND 10),
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
) WITHOUT ROWID;

-- Спрямовані стосунки партій: ally / competitor / neutral (відсутній рядок = neutral).
CREATE TABLE party_relations (
  from_party_id TEXT NOT NULL REFERENCES parties (id) ON DELETE CASCADE,
  to_party_id   TEXT NOT NULL REFERENCES parties (id) ON DELETE CASCADE,
  relation      TEXT NOT NULL CHECK (relation IN ('ally', 'competitor', 'neutral')),
  PRIMARY KEY (from_party_id, to_party_id),
  CHECK (from_party_id <> to_party_id)
) WITHOUT ROWID;

CREATE TABLE regions (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL CHECK (length(trim(name)) > 0),
  population       INTEGER NOT NULL CHECK (population >= 0),
  description      TEXT NOT NULL DEFAULT '',
  native_leader_id TEXT REFERENCES people (id) ON DELETE SET NULL,
  is_capital       INTEGER NOT NULL DEFAULT 0 CHECK (is_capital IN (0, 1)),
  path_d           TEXT NOT NULL DEFAULT '',
  sort_order       INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL
) WITHOUT ROWID;

-- Не більше однієї столиці одночасно.
CREATE UNIQUE INDEX regions_single_capital ON regions (is_capital) WHERE is_capital = 1;

-- Базова популярність партій у регіоні, у відсотках; сума за регіон = 100.
CREATE TABLE region_party_popularity (
  region_id  TEXT NOT NULL REFERENCES regions (id) ON DELETE CASCADE,
  party_id   TEXT NOT NULL REFERENCES parties (id) ON DELETE CASCADE,
  popularity REAL NOT NULL CHECK (popularity >= 0 AND popularity <= 100),
  PRIMARY KEY (region_id, party_id)
) WITHOUT ROWID;

-- Контури карти, які не належать жодному регіону (збережені з оригінального SVG).
CREATE TABLE map_shapes (
  id         TEXT PRIMARY KEY,
  path_d     TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('unassigned', 'decor')),
  sort_order INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- Поточний стан держави й правила (один рядок).
CREATE TABLE world_state (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  regime              TEXT NOT NULL DEFAULT 'democracy' CHECK (regime IN ('democracy', 'authoritarian')),
  security_state      TEXT NOT NULL DEFAULT 'peace' CHECK (security_state IN ('peace', 'emergency', 'martial')),
  leader_id           TEXT REFERENCES people (id) ON DELETE SET NULL,
  ruling_party_id     TEXT REFERENCES parties (id) ON DELETE SET NULL,
  resistance_level    REAL NOT NULL DEFAULT 0 CHECK (resistance_level BETWEEN 0 AND 100),
  head_of_state_title TEXT NOT NULL DEFAULT 'Президент' CHECK (length(trim(head_of_state_title)) > 0),
  election_threshold  REAL NOT NULL DEFAULT 5 CHECK (election_threshold BETWEEN 0 AND 100),
  population_per_seat INTEGER NOT NULL DEFAULT 50000 CHECK (population_per_seat > 0),
  world_date          TEXT,
  updated_at          INTEGER NOT NULL
);

INSERT INTO world_state (id, updated_at) VALUES (1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);

-- Кількість місць у регіоні: населення / населення на місце, округлення до найближчого, мінімум 1.
CREATE VIEW v_region_seats AS
SELECT r.id AS region_id,
       MAX(1, CAST(ROUND(r.population * 1.0 / s.population_per_seat) AS INTEGER)) AS seats
FROM regions AS r
CROSS JOIN world_state AS s;

-- Вибори. Результати не мають зовнішніх ключів на реєстр: архів переживає видалення партій і регіонів,
-- а назви й кольори на момент виборів зберігає snapshot_json.
CREATE TABLE elections (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL CHECK (kind IN ('parliament', 'senate', 'presidential')),
  seed              INTEGER NOT NULL,
  held_at           INTEGER NOT NULL,
  world_date        TEXT,
  status            TEXT NOT NULL DEFAULT 'committed' CHECK (status IN ('draft', 'committed', 'dissolved', 'impeached')),
  total_seats       INTEGER CHECK (total_seats IS NULL OR total_seats >= 0),
  government_formed INTEGER NOT NULL DEFAULT 0 CHECK (government_formed IN (0, 1)),
  winner_person_id  TEXT,
  winner_party_id   TEXT,
  ruleset_json      TEXT NOT NULL DEFAULT '{}',
  overrides_json    TEXT NOT NULL DEFAULT '{}',
  snapshot_json     TEXT NOT NULL DEFAULT '{}',
  created_at        INTEGER NOT NULL
);
CREATE INDEX elections_kind_time ON elections (kind, held_at DESC);

CREATE TABLE election_regional (
  election_id  TEXT NOT NULL REFERENCES elections (id) ON DELETE CASCADE,
  region_id    TEXT NOT NULL,
  round        INTEGER NOT NULL DEFAULT 1 CHECK (round >= 1),
  subject_kind TEXT NOT NULL CHECK (subject_kind IN ('party', 'person')),
  subject_id   TEXT NOT NULL,
  votes        INTEGER NOT NULL DEFAULT 0 CHECK (votes >= 0),
  seats        INTEGER NOT NULL DEFAULT 0 CHECK (seats >= 0),
  PRIMARY KEY (election_id, region_id, round, subject_kind, subject_id)
) WITHOUT ROWID;
CREATE INDEX election_regional_subject ON election_regional (subject_kind, subject_id);

-- Склад парламенту після виборів і коаліційний статус партій.
CREATE TABLE election_party_status (
  election_id TEXT NOT NULL REFERENCES elections (id) ON DELETE CASCADE,
  party_id    TEXT NOT NULL,
  seats       INTEGER NOT NULL CHECK (seats >= 0),
  status      TEXT CHECK (status IS NULL OR status IN ('coalition', 'opposition')),
  loyalty     REAL CHECK (loyalty IS NULL OR loyalty BETWEEN 0 AND 100),
  PRIMARY KEY (election_id, party_id)
) WITHOUT ROWID;

CREATE TABLE election_senate_seats (
  election_id TEXT NOT NULL REFERENCES elections (id) ON DELETE CASCADE,
  region_id   TEXT NOT NULL,
  seat_no     INTEGER NOT NULL CHECK (seat_no >= 1),
  party_id    TEXT NOT NULL,
  PRIMARY KEY (election_id, region_id, seat_no)
) WITHOUT ROWID;

-- Голосування: закони, референдуми, укази, імпічмент, вотум недовіри — одна таблиця.
CREATE TABLE votes (
  id                     TEXT PRIMARY KEY,
  kind                   TEXT NOT NULL CHECK (kind IN ('bill', 'referendum', 'decree', 'impeachment', 'no_confidence')),
  held_at                INTEGER NOT NULL,
  world_date             TEXT,
  title                  TEXT NOT NULL,
  body                   TEXT NOT NULL DEFAULT '',
  category               TEXT NOT NULL DEFAULT '',
  initiator              TEXT CHECK (initiator IS NULL OR initiator IN ('coalition', 'opposition')),
  verdict                TEXT NOT NULL,
  parliament_election_id TEXT REFERENCES elections (id) ON DELETE SET NULL,
  president_election_id  TEXT REFERENCES elections (id) ON DELETE SET NULL,
  extra_json             TEXT NOT NULL DEFAULT '{}',
  created_at             INTEGER NOT NULL
);
CREATE INDEX votes_time ON votes (held_at DESC);

CREATE TABLE vote_tallies (
  vote_id       TEXT NOT NULL REFERENCES votes (id) ON DELETE CASCADE,
  chamber       TEXT NOT NULL CHECK (chamber IN ('house', 'senate', 'judges')),
  votes_for     INTEGER NOT NULL CHECK (votes_for >= 0),
  votes_against INTEGER NOT NULL CHECK (votes_against >= 0),
  total         INTEGER NOT NULL CHECK (total >= 0),
  needed        INTEGER CHECK (needed IS NULL OR needed >= 0),
  PRIMARY KEY (vote_id, chamber)
) WITHOUT ROWID;

CREATE TABLE vote_breakdowns (
  vote_id       TEXT NOT NULL REFERENCES votes (id) ON DELETE CASCADE,
  chamber       TEXT NOT NULL CHECK (chamber IN ('house', 'senate', 'judges')),
  subject_kind  TEXT NOT NULL CHECK (subject_kind IN ('party', 'person')),
  subject_id    TEXT NOT NULL,
  seats         INTEGER NOT NULL DEFAULT 0 CHECK (seats >= 0),
  votes_for     INTEGER NOT NULL CHECK (votes_for >= 0),
  votes_against INTEGER NOT NULL CHECK (votes_against >= 0),
  PRIMARY KEY (vote_id, chamber, subject_kind, subject_id)
) WITHOUT ROWID;

-- Єдиний журнал подій (новини, системні повідомлення, наслідки рішень).
CREATE TABLE events (
  id             TEXT PRIMARY KEY,
  occurred_at    INTEGER NOT NULL,
  world_date     TEXT,
  kind           TEXT NOT NULL CHECK (kind IN ('election', 'senate', 'government', 'legislation', 'constitutional', 'regime', 'decree', 'security', 'publication', 'system')),
  title          TEXT,
  body           TEXT NOT NULL,
  color          TEXT,
  image_asset_id TEXT REFERENCES assets (id) ON DELETE SET NULL,
  pinned         INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  ref_kind       TEXT,
  ref_id         TEXT,
  payload_json   TEXT NOT NULL DEFAULT '{}'
) WITHOUT ROWID;
CREATE INDEX events_time ON events (occurred_at DESC);

-- Журнал дій для Undo/Redo: кожен запис містить SQL-інструкції, що скасовують і повторюють дію.
CREATE TABLE action_log (
  seq       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        INTEGER NOT NULL,
  action    TEXT NOT NULL,
  summary   TEXT NOT NULL,
  undo_json TEXT NOT NULL,
  redo_json TEXT NOT NULL,
  undone    INTEGER NOT NULL DEFAULT 0 CHECK (undone IN (0, 1))
);
