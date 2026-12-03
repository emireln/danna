// Localized Windows system tray icon and menu matching electron/main.cjs.
use crate::i18n::{shell_language, shell_text};
use crate::settings;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub const TRAY_ID: &str = "danna-tray";
pub static QUITTING: AtomicBool = AtomicBool::new(false);

pub fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let saved = settings::get().language;
    let sys = sys_locale::get_locale();
    let lang = shell_language(saved.as_deref(), sys.as_deref());
    let text = shell_text(lang);

    let open = MenuItem::with_id(app, "open", text.open, true, None::<&str>)?;
    let learn = MenuItem::with_id(app, "learn", text.learn, true, None::<&str>)?;
    let review = MenuItem::with_id(app, "review", text.review, true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", text.quit, true, None::<&str>)?;

    Menu::with_items(app, &[&open, &learn, &review, &sep, &quit])
}

pub fn refresh_tray_menu(app: &AppHandle) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(menu) = build_tray_menu(app) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_tray_menu(app)?;
    let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))
        .or_else(|_| Image::from_bytes(include_bytes!("../../build/icon.png")))?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Danna")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main_window(app),
            "learn" => {
                show_main_window(app);
                let _ = app.emit("app:navigate", "/");
            }
            "review" => {
                show_main_window(app);
                let _ = app.emit("app:navigate", "/review");
            }
            "quit" => {
                QUITTING.store(true, Ordering::SeqCst);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let visible = win.is_visible().unwrap_or(false);
                    let focused = win.is_focused().unwrap_or(false);
                    if visible && focused {
                        let _ = win.hide();
                    } else {
                        show_main_window(app);
                    }
                }
            } else if let TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}
