use crate::error::{fail, AppResult};
use rusqlite::Connection;

/// Версія схеми, яку створює ця збірка програми.
pub const CURRENT_VERSION: i64 = 3;

/// Усі міграції в порядку зростання версії. Нова версія додається новим елементом і новим .sql-файлом.
const MIGRATIONS: &[(i64, &str)] = &[
    (1, include_str!("../migrations/0001_init.sql")),
    (2, include_str!("../migrations/0002_election_results.sql")),
    (3, include_str!("../migrations/0003_region_geometry.sql")),
];

pub fn user_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |row| row.get(0))?)
}

/// Застосовує відсутні міграції, кожну в окремій транзакції. Повертає підсумкову версію.
pub fn migrate(conn: &mut Connection) -> AppResult<i64> {
    let mut version = user_version(conn)?;
    if version > CURRENT_VERSION {
        return fail(format!(
            "Файл світу має версію схеми {version}, а ця збірка підтримує до {CURRENT_VERSION}. Оновіть програму."
        ));
    }
    for (target, sql) in MIGRATIONS {
        if *target > version {
            let tx = conn.transaction()?;
            tx.execute_batch(sql)?;
            tx.execute_batch(&format!("PRAGMA user_version = {target};"))?;
            tx.commit()?;
            version = *target;
        }
    }
    Ok(version)
}
