mod commands;
mod error;
mod migrations;
mod worlds;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(worlds::Worlds::default())
        .invoke_handler(tauri::generate_handler![
            commands::app_paths,
            commands::list_worlds,
            commands::create_world,
            commands::open_world,
            commands::close_world,
            commands::active_world,
            commands::clone_world,
            commands::rename_world,
            commands::delete_world,
            commands::backup_active,
            commands::list_backups,
            commands::restore_backup,
            commands::db_select,
            commands::db_execute,
            commands::db_tx,
            commands::get_app_settings,
            commands::set_app_settings,
            commands::save_text_file,
        ])
        .run(tauri::generate_context!())
        .expect("помилка під час запуску застосунку Tauri");
}
