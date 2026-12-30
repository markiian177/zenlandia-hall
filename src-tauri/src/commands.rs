use crate::error::{fail, AppError, AppResult};
use crate::worlds::{self, BackupInfo, Dirs, OpenWorld, WorldInfo, Worlds};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use tauri::{AppHandle, Manager, State};

fn dirs(app: &AppHandle) -> AppResult<Dirs> {
    let root = app.path().app_data_dir()?;
    Dirs::ensure(root)
}

fn with_active<T>(worlds: &Worlds, action: impl FnOnce(&mut OpenWorld) -> AppResult<T>) -> AppResult<T> {
    let mut guard = worlds.active.lock().map_err(|_| worlds::lock_error())?;
    match guard.as_mut() {
        Some(world) => action(world),
        None => fail("Жоден світ не відкрито"),
    }
}

// ---------------------------------------------------------------------------------------------
// Обмін значеннями між JSON і SQLite
// ---------------------------------------------------------------------------------------------

fn json_to_sql(value: &Value) -> AppResult<SqlValue> {
    Ok(match value {
        Value::Null => SqlValue::Null,
        Value::Bool(flag) => SqlValue::Integer(i64::from(*flag)),
        Value::Number(number) => {
            if let Some(integer) = number.as_i64() {
                SqlValue::Integer(integer)
            } else if let Some(real) = number.as_f64() {
                SqlValue::Real(real)
            } else {
                return fail("Число поза допустимим діапазоном");
            }
        }
        Value::String(text) => SqlValue::Text(text.clone()),
        Value::Object(object) => match object.get("__blob") {
            Some(Value::String(encoded)) => SqlValue::Blob(STANDARD.decode(encoded)?),
            _ => return fail("Невідомий формат параметра: очікувався {\"__blob\": \"...\"}"),
        },
        Value::Array(_) => return fail("Масиви не можна передавати як параметри SQL"),
    })
}

fn bind(params: &[Value]) -> AppResult<Vec<SqlValue>> {
    params.iter().map(json_to_sql).collect()
}

fn value_ref_to_json(value: ValueRef<'_>) -> Value {
    match value {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(integer) => Value::from(integer),
        ValueRef::Real(real) => serde_json::Number::from_f64(real).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(bytes) => Value::String(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(bytes) => json!({ "__blob": STANDARD.encode(bytes) }),
    }
}

fn select_rows(conn: &Connection, sql: &str, params: &[Value]) -> AppResult<Vec<Value>> {
    let bound = bind(params)?;
    let mut statement = conn.prepare(sql)?;
    let names: Vec<String> = statement.column_names().iter().map(|name| name.to_string()).collect();
    let mut rows = statement.query(params_from_iter(bound.iter()))?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut object = Map::new();
        for (index, name) in names.iter().enumerate() {
            object.insert(name.clone(), value_ref_to_json(row.get_ref(index)?));
        }
        out.push(Value::Object(object));
    }
    Ok(out)
}

// ---------------------------------------------------------------------------------------------
// Доступ до бази відкритого світу
// ---------------------------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct Statement {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<Value>,
}

#[tauri::command]
pub async fn db_select(state: State<'_, Worlds>, sql: String, params: Vec<Value>) -> AppResult<Vec<Value>> {
    with_active(&state, |world| select_rows(&world.conn, &sql, &params))
}

#[tauri::command]
pub async fn db_execute(state: State<'_, Worlds>, sql: String, params: Vec<Value>) -> AppResult<usize> {
    with_active(&state, |world| {
        let bound = bind(&params)?;
        Ok(world.conn.execute(&sql, params_from_iter(bound.iter()))?)
    })
}

/// Виконує набір інструкцій як одну транзакцію: або все, або нічого.
#[tauri::command]
pub async fn db_tx(state: State<'_, Worlds>, statements: Vec<Statement>) -> AppResult<usize> {
    with_active(&state, |world| {
        let tx = world.conn.transaction()?;
        let mut changed = 0usize;
        for statement in &statements {
            let bound = bind(&statement.params)?;
            changed += tx.execute(&statement.sql, params_from_iter(bound.iter()))?;
        }
        tx.commit()?;
        Ok(changed)
    })
}

// ---------------------------------------------------------------------------------------------
// Світи: список, створення, відкриття, клонування, перейменування, видалення
// ---------------------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPaths {
    pub data_dir: String,
    pub worlds_dir: String,
    pub backups_dir: String,
}

#[tauri::command]
pub async fn app_paths(app: AppHandle) -> AppResult<AppPaths> {
    let dirs = dirs(&app)?;
    Ok(AppPaths {
        data_dir: dirs.root.to_string_lossy().to_string(),
        worlds_dir: dirs.worlds.to_string_lossy().to_string(),
        backups_dir: dirs.backups.to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub async fn list_worlds(app: AppHandle) -> AppResult<Vec<WorldInfo>> {
    let dirs = dirs(&app)?;
    Ok(worlds::list(&dirs.worlds))
}

/// Створює порожній світ із актуальною схемою та робить його активним.
#[tauri::command]
pub async fn create_world(app: AppHandle, state: State<'_, Worlds>, id: String, name: String) -> AppResult<WorldInfo> {
    let dirs = dirs(&app)?;
    if !worlds::valid_id(&id) {
        return fail("Недопустимий ідентифікатор світу");
    }
    let name = worlds::clean_name(&name)?;
    let path = worlds::world_path(&dirs.worlds, &id);
    if path.exists() {
        return fail("Світ із таким ідентифікатором уже існує");
    }
    let created = (|| -> AppResult<Connection> {
        let conn = worlds::open_connection(&path)?;
        let created_at = worlds::now_ms().to_string();
        conn.execute(
            "INSERT INTO meta (key, value) VALUES ('name', ?1), ('created_at', ?2), ('app_version', ?3)",
            rusqlite::params![name, created_at, env!("CARGO_PKG_VERSION")],
        )?;
        Ok(conn)
    })();
    let conn = match created {
        Ok(conn) => conn,
        Err(error) => {
            worlds::remove_world_files(&path);
            return Err(error);
        }
    };
    worlds::activate(&state, OpenWorld { id: id.clone(), path: path.clone(), conn })?;
    Ok(worlds::read_info(&path, &id))
}

#[tauri::command]
pub async fn open_world(app: AppHandle, state: State<'_, Worlds>, id: String) -> AppResult<WorldInfo> {
    let dirs = dirs(&app)?;
    if !worlds::valid_id(&id) {
        return fail("Недопустимий ідентифікатор світу");
    }
    let path = worlds::world_path(&dirs.worlds, &id);
    if !path.exists() {
        return fail("Файл світу не знайдено");
    }
    let already_open = {
        let guard = state.active.lock().map_err(|_| worlds::lock_error())?;
        guard.as_ref().map(|world| world.id == id).unwrap_or(false)
    };
    if !already_open {
        let conn = worlds::open_connection(&path)?;
        worlds::activate(&state, OpenWorld { id: id.clone(), path: path.clone(), conn })?;
    }
    Ok(worlds::read_info(&path, &id))
}

#[tauri::command]
pub async fn close_world(state: State<'_, Worlds>) -> AppResult<()> {
    let mut guard = state.active.lock().map_err(|_| worlds::lock_error())?;
    *guard = None;
    Ok(())
}

#[tauri::command]
pub async fn active_world(state: State<'_, Worlds>) -> AppResult<Option<WorldInfo>> {
    let guard = state.active.lock().map_err(|_| worlds::lock_error())?;
    Ok(guard.as_ref().map(|world| worlds::read_info(&world.path, &world.id)))
}

/// Копія світу («а що якби»): повна або чиста (без історії виборів, голосувань і подій) копія файлу під новою назвою.
#[tauri::command]
pub async fn clone_world(
    app: AppHandle,
    id: String,
    new_id: String,
    new_name: String,
    clean: Option<bool>,
    country_name: Option<String>,
) -> AppResult<WorldInfo> {
    let dirs = dirs(&app)?;
    if !worlds::valid_id(&id) || !worlds::valid_id(&new_id) {
        return fail("Недопустимий ідентифікатор світу");
    }
    let name = worlds::clean_name(&new_name)?;
    let source = worlds::world_path(&dirs.worlds, &id);
    let target = worlds::world_path(&dirs.worlds, &new_id);
    if !source.exists() {
        return fail("Вихідний світ не знайдено");
    }
    if target.exists() {
        return fail("Світ із таким ідентифікатором уже існує");
    }
    let copied = (|| -> AppResult<()> {
        {
            let reader = Connection::open_with_flags(&source, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            let target_text = target.to_string_lossy().to_string();
            reader.execute("VACUUM INTO ?1", [&target_text])?;
        }
        let mut conn = worlds::open_connection(&target)?;
        let tx = conn.transaction()?;
        let now = worlds::now_ms();
        let now_str = now.to_string();
        tx.execute(
            "INSERT INTO meta (key, value) VALUES ('name', ?1), ('created_at', ?2), ('cloned_from', ?3) \
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            rusqlite::params![name, now_str, id],
        )?;
        if let Some(raw_country) = country_name {
            let trimmed = raw_country.trim();
            if !trimmed.is_empty() {
                let encoded = serde_json::to_string(trimmed)?;
                tx.execute(
                    "INSERT INTO settings (key, value_json, updated_at) VALUES ('world.countryName', ?1, ?2) \
                     ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                    rusqlite::params![encoded, now],
                )?;
            }
        }
        if clean.unwrap_or(false) {
            tx.execute_batch(
                "DELETE FROM vote_breakdowns;
                 DELETE FROM vote_tallies;
                 DELETE FROM votes;
                 DELETE FROM election_senate_seats;
                 DELETE FROM election_party_status;
                 DELETE FROM election_regional;
                 DELETE FROM elections;
                 DELETE FROM events;
                 DELETE FROM action_log;
                 UPDATE world_state
                    SET regime = 'democracy',
                        security_state = 'peace',
                        leader_id = NULL,
                        ruling_party_id = NULL,
                        resistance_level = 0
                  WHERE id = 1;",
            )?;
            let event_id = format!("clean-{now}");
            let body = format!("Створено чисту копію світу «{name}» (без історії виборів і голосувань).");
            tx.execute(
                "INSERT INTO events (id, occurred_at, kind, title, body, pinned, payload_json) \
                 VALUES (?1, ?2, 'system', 'Новий старт', ?3, 0, '{}')",
                rusqlite::params![event_id, now, body],
            )?;
        }
        tx.commit()?;
        Ok(())
    })();
    if let Err(error) = copied {
        worlds::remove_world_files(&target);
        return Err(error);
    }
    Ok(worlds::read_info(&target, &new_id))
}

#[tauri::command]
pub async fn rename_world(app: AppHandle, state: State<'_, Worlds>, id: String, name: String) -> AppResult<WorldInfo> {
    let dirs = dirs(&app)?;
    if !worlds::valid_id(&id) {
        return fail("Недопустимий ідентифікатор світу");
    }
    let name = worlds::clean_name(&name)?;
    let path = worlds::world_path(&dirs.worlds, &id);
    if !path.exists() {
        return fail("Файл світу не знайдено");
    }
    let sql = "INSERT INTO meta (key, value) VALUES ('name', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value";
    {
        let guard = state.active.lock().map_err(|_| worlds::lock_error())?;
        if let Some(world) = guard.as_ref() {
            if world.id == id {
                world.conn.execute(sql, [&name])?;
                return Ok(worlds::read_info(&path, &id));
            }
        }
    }
    let conn = worlds::open_connection(&path)?;
    conn.execute(sql, [&name])?;
    drop(conn);
    Ok(worlds::read_info(&path, &id))
}

/// Видаляє файл світу. Резервні копії залишаються в папці backups, щоб випадкове видалення можна було відкотити.
#[tauri::command]
pub async fn delete_world(app: AppHandle, state: State<'_, Worlds>, id: String) -> AppResult<()> {
    let dirs = dirs(&app)?;
    if !worlds::valid_id(&id) {
        return fail("Недопустимий ідентифікатор світу");
    }
    {
        let mut guard = state.active.lock().map_err(|_| worlds::lock_error())?;
        if guard.as_ref().map(|world| world.id == id).unwrap_or(false) {
            *guard = None;
        }
    }
    let path = worlds::world_path(&dirs.worlds, &id);
    if !path.exists() {
        return fail("Файл світу не знайдено");
    }
    worlds::remove_world_files(&path);
    Ok(())
}

#[tauri::command]
pub async fn backup_active(app: AppHandle, state: State<'_, Worlds>, label: String) -> AppResult<BackupInfo> {
    let dirs = dirs(&app)?;
    with_active(&state, |world| {
        let dir = dirs.backups.join(&world.id);
        worlds::backup_into(&world.conn, &dir, &label)
    })
}

/// Відновлює світ із резервної копії. Спершу копія перевіряється й копіюється в тимчасовий файл, потім поточний стан
/// зберігається як копія «pre-restore» (на випадок помилки), і лише після цього файл світу підміняється.
#[tauri::command]
pub async fn restore_backup(app: AppHandle, state: State<'_, Worlds>, world_id: String, file: String) -> AppResult<WorldInfo> {
    let dirs = dirs(&app)?;
    if !worlds::valid_id(&world_id) {
        return fail("Недопустимий ідентифікатор світу");
    }
    if !worlds::valid_backup_file(&file) {
        return fail("Недопустима назва файлу резервної копії");
    }
    let backup_dir = dirs.backups.join(&world_id);
    let backup_path = backup_dir.join(&file);
    if !backup_path.exists() {
        return fail("Резервну копію не знайдено");
    }
    let world_path = worlds::world_path(&dirs.worlds, &world_id);
    let temp_path = dirs.worlds.join(format!("{world_id}.restore.tmp"));

    // 1. Копія у тимчасовий файл і перевірка, що це справжній світ. Так ротація не видалить копію, яку відновлюємо.
    fs::copy(&backup_path, &temp_path)?;
    if let Err(error) = worlds::probe(&temp_path) {
        let _ = fs::remove_file(&temp_path);
        return Err(error);
    }

    // 2. Страхова копія поточного стану і закриття відкритого з'єднання.
    let safety = (|| -> AppResult<()> {
        if !world_path.exists() {
            return Ok(());
        }
        let mut guard = state.active.lock().map_err(|_| worlds::lock_error())?;
        let active_here = guard.as_ref().map(|world| world.id == world_id).unwrap_or(false);
        if active_here {
            if let Some(world) = guard.as_ref() {
                worlds::backup_into(&world.conn, &backup_dir, "pre-restore")?;
            }
            *guard = None;
        } else {
            let reader = Connection::open_with_flags(&world_path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            worlds::backup_into(&reader, &backup_dir, "pre-restore")?;
        }
        Ok(())
    })();
    if let Err(error) = safety {
        let _ = fs::remove_file(&temp_path);
        return Err(error);
    }

    // 3. Підміна файлу світу й відкриття його знову.
    worlds::remove_world_files(&world_path);
    fs::rename(&temp_path, &world_path)?;
    let conn = worlds::open_connection(&world_path)?;
    worlds::activate(&state, OpenWorld { id: world_id.clone(), path: world_path.clone(), conn })?;
    Ok(worlds::read_info(&world_path, &world_id))
}

#[tauri::command]
pub async fn list_backups(app: AppHandle, world_id: String) -> AppResult<Vec<BackupInfo>> {
    let dirs = dirs(&app)?;
    if !worlds::valid_id(&world_id) {
        return fail("Недопустимий ідентифікатор світу");
    }
    Ok(worlds::list_backups(&dirs.backups.join(&world_id)))
}

// ---------------------------------------------------------------------------------------------
// Налаштування програми (тема, останній світ): окремий settings.json у каталозі даних
// ---------------------------------------------------------------------------------------------

#[tauri::command]
pub async fn get_app_settings(app: AppHandle) -> AppResult<Value> {
    let dirs = dirs(&app)?;
    let path = dirs.root.join("settings.json");
    if !path.exists() {
        return Ok(json!({}));
    }
    let text = fs::read_to_string(&path)?;
    // Пошкоджений файл налаштувань не повинен блокувати запуск: повертаємо порожні налаштування.
    Ok(serde_json::from_str::<Value>(&text)
        .ok()
        .filter(|value| value.is_object())
        .unwrap_or_else(|| json!({})))
}

#[tauri::command]
pub async fn set_app_settings(app: AppHandle, settings: Value) -> AppResult<()> {
    if !settings.is_object() {
        return Err(AppError("Налаштування мають бути JSON-об'єктом".to_string()));
    }
    let dirs = dirs(&app)?;
    let path = dirs.root.join("settings.json");
    let temp = dirs.root.join("settings.json.tmp");
    fs::write(&temp, serde_json::to_vec_pretty(&settings)?)?;
    fs::rename(&temp, &path)?;
    Ok(())
}

/// Атомарно записує текстовий файл (наприклад, .zenscenario) за шляхом, який обрав користувач у діалозі ОС.
#[tauri::command]
pub async fn save_text_file(path: String, contents: String) -> AppResult<()> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return fail("Некоректний шлях до файлу");
    }
    let target = std::path::Path::new(trimmed);
    let parent = match target.parent() {
        Some(dir) if !dir.as_os_str().is_empty() => dir,
        _ => return fail("Не вдалося визначити папку для збереження файлу"),
    };
    if !parent.is_dir() {
        return fail("Вибрана папка не існує");
    }
    let stamp = worlds::now_ms();
    let pid = std::process::id();
    let temp = parent.join(format!(".zenlandia-save-{pid}-{stamp}.tmp"));
    if let Err(err) = fs::write(&temp, contents.as_bytes()) {
        let _ = fs::remove_file(&temp);
        return Err(err.into());
    }
    if let Err(err) = fs::rename(&temp, target) {
        let _ = fs::remove_file(&temp);
        return Err(err.into());
    }
    Ok(())
}
