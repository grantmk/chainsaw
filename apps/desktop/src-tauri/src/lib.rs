//! The desktop shell (docs/adr/0034-desktop-tauri-shell.md): one window showing the Expo web build,
//! the platform's standard menus, the window's size and place remembered, the app's link scheme
//! opening it, and only one copy running.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // A second launch (e.g. a myapp:// link on Windows/Linux) focuses the running window instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .menu(tauri::menu::Menu::default)
        .run(tauri::generate_context!())
        .expect("error while running the desktop app");
}