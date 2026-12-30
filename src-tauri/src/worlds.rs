use crate::error::{fail, AppError, AppResult};
use crate::migrations;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub const WORLD_EXTENSION: &str = "zenworld";
/// Скільки останніх резервних копій одного світу зберігати.
pub const BACKUP_KEEP: usize = 20;

/// Відкритий зараз світ: одне з'єднання SQLite на весь час роботи з ним.
pub struct OpenWorld {
    pub id: String,
    pub path: PathBuf,
    pub conn: Connection,
}

#[derive(Default)]
pub struct Worlds {
    pub active: Mutex<Option<OpenWorld>>,
}

pub struct Dirs {
    pub root: PathBuf,
    pub worlds: PathBuf,
    pub backups: PathBuf,
}

impl Dirs {
    pub fn ensure(root: PathBuf) -> AppResult<Dirs> {
        let worlds = root.join("worlds");
        let backups = root.join("backups");
        fs::create_dir_all(&worlds)?;
        fs::create_dir_all(&backups)?;
        Ok(Dirs { root, worlds, backups })
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorldInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub schema_version: i64,
    pub error: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub file: String,
    pub path: String,
    pub size_bytes: u64,
    pub created_at_ms: i64,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn lock_error() -> AppError {
    AppError("Внутрішня помилка: не вдалося отримати доступ до відкритого світу".to_string())
}

/// Ідентифікатор файлу: латиниця в нижньому регістрі, цифри, «-» і «_», до 64 символів.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

pub fn clean_name(name: &str) -> AppResult<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return fail("Назва світу не може бути порожньою");
    }
    if trimmed.chars().count() > 80 {
        return fail("Назва світу задовга: максимум 80 символів");
    }
    Ok(trimmed.to_string())
}

pub fn world_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.{WORLD_EXTENSION}"))
}

fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut raw = path.as_os_str().to_owned();
    raw.push(suffix);
    PathBuf::from(raw)
}

fn mtime_ms(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Налаштування з'єднання: WAL, зовнішні ключі, очікування блокувань.
pub fn configure(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;",
    )?;
    Ok(())
}

/// Відкриває файл світу для читання й запису та доводить схему до актуальної версії.
pub fn open_connection(path: &Path) -> AppResult<Connection> {
    let mut conn = Connection::open(path)?;
    configure(&conn)?;
    migrations::migrate(&mut conn)?;
    Ok(conn)
}

pub fn probe(path: &Path) -> AppResult<(String, i64, i64)> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    let version = migrations::user_version(&conn)?;
    let name: String = conn.query_row("SELECT value FROM meta WHERE key = 'name'", [], |row| row.get(0))?;
    let created: i64 = conn
        .query_row("SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'created_at'", [], |row| row.get(0))
        .unwrap_or(0);
    Ok((name, created, version))
}

pub fn read_info(path: &Path, id: &str) -> WorldInfo {
    let size_bytes = fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
    let updated = mtime_ms(path).max(mtime_ms(&sidecar(path, "-wal")));
    match probe(path) {
        Ok((name, created, version)) => WorldInfo {
            id: id.to_string(),
            name,
            path: path.to_string_lossy().to_string(),
            size_bytes,
            created_at_ms: created,
            updated_at_ms: updated,
            schema_version: version,
            error: None,
        },
        Err(error) => WorldInfo {
            id: id.to_string(),
            name: id.to_string(),
            path: path.to_string_lossy().to_string(),
            size_bytes,
            created_at_ms: 0,
            updated_at_ms: updated,
            schema_version: 0,
            error: Some(error.0),
        },
    }
}

pub fn list(dir: &Path) -> Vec<WorldInfo> {
    let mut out = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some(WORLD_EXTENSION) {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|stem| stem.to_str()).map(|stem| stem.to_string()) else {
                continue;
            };
            out.push(read_info(&path, &id));
        }
    }
    out.sort_by(|a, b| b.updated_at_ms.cmp(&a.updated_at_ms));
    out
}

pub fn remove_world_files(path: &Path) {
    let _ = fs::remove_file(path);
    let _ = fs::remove_file(sidecar(path, "-wal"));
    let _ = fs::remove_file(sidecar(path, "-shm"));
}

pub fn activate(worlds: &Worlds, world: OpenWorld) -> AppResult<()> {
    let mut guard = worlds.active.lock().map_err(|_| lock_error())?;
    *guard = Some(world);
    Ok(())
}

fn sanitize_label(label: &str) -> String {
    let cleaned: String = label
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(40)
        .collect();
    if cleaned.is_empty() {
        "manual".to_string()
    } else {
        cleaned
    }
}

/// Створює узгоджену копію бази через VACUUM INTO (працює й при відкритому світі) і підчищає старі копії.
pub fn backup_into(conn: &Connection, dir: &Path, label: &str) -> AppResult<BackupInfo> {
    fs::create_dir_all(dir)?;
    let file = format!("{}-{}.{}", now_ms(), sanitize_label(label), WORLD_EXTENSION);
    let target = dir.join(&file);
    let target_text = target.to_string_lossy().to_string();
    conn.execute("VACUUM INTO ?1", [&target_text])?;
    rotate(dir, BACKUP_KEEP)?;
    Ok(BackupInfo {
        file,
        path: target_text,
        size_bytes: fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0),
        created_at_ms: now_ms(),
    })
}

fn backup_files(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = match fs::read_dir(dir) {
        Ok(entries) => entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some(WORLD_EXTENSION))
            .collect(),
        Err(_) => Vec::new(),
    };
    files.sort();
    files
}

fn rotate(dir: &Path, keep: usize) -> AppResult<()> {
    let files = backup_files(dir);
    if files.len() > keep {
        for path in &files[..files.len() - keep] {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

/// Назва файлу резервної копії: лише безпечні символи, розширення .zenworld, без шляхів.
pub fn valid_backup_file(file: &str) -> bool {
    file.ends_with(&format!(".{WORLD_EXTENSION}"))
        && file.len() <= 120
        && !file.contains("..")
        && file
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

pub fn list_backups(dir: &Path) -> Vec<BackupInfo> {
    let mut out: Vec<BackupInfo> = backup_files(dir)
        .into_iter()
        .map(|path| {
            let file = path
                .file_name()
                .map(|name| name.to_string_lossy().to_string())
                .unwrap_or_default();
            let created = file
                .split('-')
                .next()
                .and_then(|prefix| prefix.parse::<i64>().ok())
                .unwrap_or_else(|| mtime_ms(&path));
            BackupInfo {
                file,
                size_bytes: fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0),
                created_at_ms: created,
                path: path.to_string_lossy().to_string(),
            }
        })
        .collect();
    out.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
    out
}
