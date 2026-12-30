-- Версія 2: повний знімок результату виборів і прискорення журналу дій.
-- result_json зберігає результат рушія без змін, тож архів показується точно, навіть якщо реєстр уже змінився.
-- Нормалізовані рядки election_regional / election_party_status / election_senate_seats лишаються для аналітики.
ALTER TABLE elections ADD COLUMN result_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE elections ADD COLUMN engine_version INTEGER NOT NULL DEFAULT 1;

CREATE INDEX action_log_undone ON action_log (undone, seq);
