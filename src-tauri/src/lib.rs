mod config_store;
mod glass;
mod providers;

use config_store::AppConfig;
use glass::params::{EngineMode, GlassParams, GlassStats, RippleInput, SdfShape};
use glass::GlassEngine;
use parking_lot::Mutex;
use providers::agent_hub::{AgentHubProvider, AgentsSnapshot};
use providers::media_smtc::{MediaCommand, MediaSmtcProvider, MediaSnapshot};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, State};

struct ConfigState(Mutex<AppConfig>);

#[tauri::command]
fn get_app_config(cfg: State<'_, ConfigState>) -> AppConfig {
    cfg.0.lock().clone()
}

#[tauri::command]
fn save_app_config(
    app: tauri::AppHandle,
    cfg_state: State<'_, ConfigState>,
    mut config: AppConfig,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(pos) = win.outer_position() {
            config.window_x = Some(pos.x);
            config.window_y = Some(pos.y);
        }
    }
    *cfg_state.0.lock() = config.clone();
    config_store::save_config(&app, &config)
}

#[tauri::command]
fn resize_stage_window(app: tauri::AppHandle, width: f64, height: f64) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.set_size(LogicalSize::new(width.max(160.0), height.max(96.0)))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn get_glass_params(engine: State<'_, GlassEngine>) -> GlassParams {
    engine.get_params()
}

#[tauri::command]
fn update_glass_params(engine: State<'_, GlassEngine>, params: GlassParams) {
    engine.update_params(params);
}

#[tauri::command]
fn update_glass_shapes(engine: State<'_, GlassEngine>, shapes: Vec<SdfShape>) {
    engine.update_shapes(shapes);
}

#[tauri::command]
fn trigger_glass_ripple(engine: State<'_, GlassEngine>, ripple: RippleInput) {
    engine.trigger_ripple(ripple);
}

#[tauri::command]
fn get_glass_stats(engine: State<'_, GlassEngine>) -> GlassStats {
    engine.get_stats()
}

#[tauri::command]
fn set_window_topmost(
    app: tauri::AppHandle,
    engine: State<'_, GlassEngine>,
    always_on_top: bool,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.set_always_on_top(always_on_top)
            .map_err(|e| e.to_string())?;
    }
    engine.set_topmost(always_on_top);
    Ok(())
}

// --- Windows SMTC Media Provider Commands ---

#[tauri::command]
fn media_get_snapshot(media: State<'_, MediaSmtcProvider>) -> MediaSnapshot {
    media.get_snapshot()
}

#[tauri::command]
fn media_toggle_play_pause(media: State<'_, MediaSmtcProvider>) {
    media.send_command(MediaCommand::TogglePlayPause);
}

#[tauri::command]
fn media_next(media: State<'_, MediaSmtcProvider>) {
    media.send_command(MediaCommand::Next);
}

#[tauri::command]
fn media_previous(media: State<'_, MediaSmtcProvider>) {
    media.send_command(MediaCommand::Previous);
}

#[tauri::command]
fn media_seek(media: State<'_, MediaSmtcProvider>, position_ms: i64) {
    media.send_command(MediaCommand::Seek(position_ms));
}

#[tauri::command]
fn media_select_source(media: State<'_, MediaSmtcProvider>, source_id: Option<String>) {
    media.send_command(MediaCommand::SelectSource(source_id));
}

#[tauri::command]
fn media_refresh(media: State<'_, MediaSmtcProvider>) {
    media.send_command(MediaCommand::Refresh);
}

// --- AI Agent Hub Provider Commands (Antigravity + Codex + Webhook) ---

#[tauri::command]
fn agents_get_snapshot(hub: State<'_, AgentHubProvider>) -> AgentsSnapshot {
    hub.get_snapshot()
}

#[tauri::command]
fn agents_refresh(hub: State<'_, AgentHubProvider>) {
    hub.refresh_now();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let main_window = app
                .get_webview_window("main")
                .expect("main window must exist");

            // Load persisted config and restore window state
            let mut saved_cfg = config_store::load_config(app.handle());
            // Always start out of screenshot freeze mode
            saved_cfg.glass.screenshot_mode = false;

            if let (Some(x), Some(y)) = (saved_cfg.window_x, saved_cfg.window_y) {
                if x > -3840 && x < 7680 && y > -2160 && y < 4320 {
                    let _ = main_window.set_position(PhysicalPosition::new(x, y));
                }
            }
            let _ = main_window.set_always_on_top(saved_cfg.always_on_top);

            // Start Dual-Engine Native Liquid Glass Engine with restored params
            let engine = GlassEngine::start(
                app.handle().clone(),
                main_window.clone(),
                saved_cfg.glass.clone(),
                saved_cfg.always_on_top,
            );
            app.manage(engine);
            app.manage(ConfigState(Mutex::new(saved_cfg)));

            // Start Built-in Provider #1: Windows SMTC Media Provider
            let media_provider = MediaSmtcProvider::start(app.handle().clone());
            app.manage(media_provider);

            // Start Built-in Provider #2: AI Agent Hub (Antigravity + Codex + Webhook)
            let agent_hub = AgentHubProvider::start(app.handle().clone());
            app.manage(agent_hub);

            // System Tray with quick controls
            let open_settings_i =
                MenuItem::with_id(app, "open_settings", "外观与材质设置 (Liquid / Eco)", true, None::<&str>)?;
            let toggle_mode_i =
                MenuItem::with_id(app, "toggle_mode", "快速切换引擎 (Liquid ↔ Eco)", true, None::<&str>)?;
            let toggle_shot_i = MenuItem::with_id(
                app,
                "toggle_screenshot",
                "截屏友好模式 (冻结折射背景)",
                true,
                None::<&str>,
            )?;
            let show_hide_i =
                MenuItem::with_id(app, "show_hide", "显示 / 隐藏组件", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_i = MenuItem::with_id(app, "quit", "退出 LiquidGlassWidget", true, None::<&str>)?;

            let menu = Menu::with_items(
                app,
                &[
                    &open_settings_i,
                    &toggle_mode_i,
                    &toggle_shot_i,
                    &show_hide_i,
                    &sep,
                    &quit_i,
                ],
            )?;

            let icon = app.default_window_icon().cloned();
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("LiquidGlassWidget — 液态玻璃桌面组件")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open_settings" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app.emit("app://toggle-settings", true);
                    }
                    "toggle_mode" => {
                        let engine = app.state::<GlassEngine>();
                        let next: EngineMode = engine.toggle_mode();
                        let _ = app.emit("glass://mode-changed", next);
                    }
                    "toggle_screenshot" => {
                        let engine = app.state::<GlassEngine>();
                        let enabled = engine.toggle_screenshot_mode();
                        let _ = app.emit("glass://screenshot-changed", enabled);
                    }
                    "show_hide" => {
                        if let Some(win) = app.get_webview_window("main") {
                            if win.is_visible().unwrap_or(false) {
                                let _ = win.hide();
                            } else {
                                let _ = win.show();
                                let _ = win.set_focus();
                            }
                        }
                    }
                    "quit" => {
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
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                });

            if let Some(ic) = icon {
                tray_builder = tray_builder.icon(ic);
            }
            let _ = tray_builder.build(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_config,
            save_app_config,
            resize_stage_window,
            get_glass_params,
            update_glass_params,
            update_glass_shapes,
            trigger_glass_ripple,
            get_glass_stats,
            set_window_topmost,
            media_get_snapshot,
            media_toggle_play_pause,
            media_next,
            media_previous,
            media_seek,
            media_select_source,
            media_refresh,
            agents_get_snapshot,
            agents_refresh,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LiquidGlassWidget");
}
