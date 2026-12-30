-- Версія 3: зберігання обчисленої геометрії регіонів (межі, центроїд, точка підпису, сусіди).
-- Це похідні дані: їх можна безпечно видалити й перерахувати з regions.path_d, тому вони не потрапляють в журнал Undo.
CREATE TABLE region_geometry (
  region_id      TEXT PRIMARY KEY REFERENCES regions (id) ON DELETE CASCADE,
  bbox_x         REAL NOT NULL,
  bbox_y         REAL NOT NULL,
  bbox_w         REAL NOT NULL,
  bbox_h         REAL NOT NULL,
  centroid_x     REAL NOT NULL,
  centroid_y     REAL NOT NULL,
  label_x        REAL NOT NULL,
  label_y        REAL NOT NULL,
  area           REAL NOT NULL,
  neighbors_json TEXT NOT NULL DEFAULT '[]',
  path_hash      TEXT NOT NULL
) WITHOUT ROWID;
