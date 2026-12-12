use crate::glass::params::GlassParams;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn default_true() -> bool {
    true
}

fn default_normal() -> String {
    "normal".to_string()
}

fn default_vertical() -> String {
    "vertical".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub glass: GlassParams,
    pub active_preset: String,
    pub always_on_top: bool,
    /// Music player card view mode: "compact" | "normal" | "expanded"
    pub view_mode: String,
    /// AI Agent Hub card view mode: "compact" | "normal" | "expanded"
    #[serde(default = "default_normal")]
    pub agent_view_mode: String,
    /// Toggle individual widgets cleanly
    #[serde(default = "default_true")]
    pub show_music: bool,
    #[serde(default = "default_true")]
    pub show_agents: bool,
    /// Multi-card layout orientation: "vertical" | "horizontal"
    #[serde(default = "default_vertical")]
    pub layout_direction: String,
    pub active_widget: String,
    pub satellite_fused: bool,
    pub window_x: Option<i32>,
    pub window_y: Option<i32>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            glass: GlassParams::default(),
            active_preset: "classic".to_string(),
            always_on_top: true,
            view_mode: "normal".to_string(),
            agent_view_mode: "normal".to_string(),
            show_music: true,
            show_agents: true,
            layout_direction: "vertical".to_string(),
            active_widget: "music-player".to_string(),
            satellite_fused: false,
            window_x: None,
            window_y: None,
        }
    }
}

pub fn config_file_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    let _ = fs::create_dir_all(&dir);
    Some(dir.join("config.json"))
}

pub fn load_config(app: &AppHandle) -> AppConfig {
    let Some(path) = config_file_path(app) else {
        return AppConfig::default();
    };
    match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str::<AppConfig>(&content).unwrap_or_default(),
        Err(_) => AppConfig::default(),
    }
}

pub fn save_config(app: &AppHandle, config: &AppConfig) -> Result<(), String> {
    let Some(path) = config_file_path(app) else {
        return Err("Unable to resolve app config directory".to_string());
    };
    let json = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}
