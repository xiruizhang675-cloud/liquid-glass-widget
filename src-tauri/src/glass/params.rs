use serde::{Deserialize, Serialize};
use std::time::Instant;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineMode {
    Liquid,
    Eco,
}

impl Default for EngineMode {
    fn default() -> Self {
        Self::Liquid
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SdfShape {
    /// Top-left X in logical CSS pixels relative to window client area
    pub x: f32,
    /// Top-left Y in logical CSS pixels relative to window client area
    pub y: f32,
    /// Width in logical CSS pixels
    pub width: f32,
    /// Height in logical CSS pixels
    pub height: f32,
    /// Corner radius in logical CSS pixels
    pub radius: f32,
    /// Visual elevation (0.0..2.0) controlling dynamic shadow & hover lift
    pub elevation: f32,
    /// Whether this shape participates in SDF rendering
    pub active: bool,
    /// When true, renders as a crisp independent glass body (no metaball sticking)
    #[serde(default)]
    pub detached: bool,
}

impl Default for SdfShape {
    fn default() -> Self {
        Self {
            x: 60.0,
            y: 60.0,
            width: 340.0,
            height: 120.0,
            radius: 34.0,
            elevation: 1.0,
            active: true,
            detached: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlassParams {
    pub mode: EngineMode,
    /// Optical refraction bending strength (0.0 .. 2.0)
    pub refraction: f32,
    /// RGB chromatic aberration at curved bevels (0.0 .. 2.0)
    pub dispersion: f32,
    /// Dynamic blur spread radius in logical px (0.0 .. 24.0)
    pub blur_radius: f32,
    /// Curved optical rim width in logical px (6.0 .. 52.0)
    pub bevel_width: f32,
    /// Fresnel & specular rim highlight intensity (0.0 .. 2.0)
    pub specular: f32,
    /// Translucent glass body tint opacity (0.0 .. 0.45)
    pub tint_alpha: f32,
    /// iOS-like vibrancy saturation boost (0.8 .. 1.8)
    pub vibrancy: f32,
    /// SDF smooth-minimum fluid fusion radius in logical px (0.0 .. 48.0)
    pub smooth_k: f32,
    /// Dynamic outer & caustic shadow intensity (0.0 .. 1.5)
    pub shadow_strength: f32,
    /// Auto-adapt tint & foreground contrast to live desktop luminance
    pub adaptive_tint: bool,
    /// Freeze captured desktop & disable WDA_EXCLUDEFROMCAPTURE for OS screenshots
    pub screenshot_mode: bool,
    /// Active SDF glass shapes inside the transparent stage (max 8)
    pub shapes: Vec<SdfShape>,
}

impl Default for GlassParams {
    fn default() -> Self {
        Self {
            mode: EngineMode::Liquid,
            refraction: 1.05,
            dispersion: 0.90,
            blur_radius: 5.5,
            bevel_width: 24.0,
            specular: 1.10,
            tint_alpha: 0.11,
            vibrancy: 1.24,
            smooth_k: 26.0,
            shadow_strength: 0.90,
            adaptive_tint: true,
            screenshot_mode: false,
            shapes: vec![
                SdfShape {
                    x: 34.0,
                    y: 26.0,
                    width: 388.0,
                    height: 158.0,
                    radius: 34.0,
                    elevation: 1.0,
                    active: true,
                    detached: false,
                },
            ],
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RippleInput {
    pub x: f32,
    pub y: f32,
    pub strength: f32,
}

#[derive(Debug, Clone, Copy)]
pub struct ActiveRipple {
    pub x: f32,
    pub y: f32,
    pub strength: f32,
    pub started_at: Instant,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlassStats {
    pub mode: EngineMode,
    pub fps: f32,
    pub active_gpu_name: String,
    pub avg_luminance: f32,
    pub is_dark_backdrop: bool,
    pub monitor_width: u32,
    pub monitor_height: u32,
    pub capture_active: bool,
    pub screenshot_mode: bool,
    pub last_error: Option<String>,
}

impl Default for GlassStats {
    fn default() -> Self {
        Self {
            mode: EngineMode::Liquid,
            fps: 0.0,
            active_gpu_name: "Initializing...".to_string(),
            avg_luminance: 0.35,
            is_dark_backdrop: true,
            monitor_width: 0,
            monitor_height: 0,
            capture_active: false,
            screenshot_mode: false,
            last_error: None,
        }
    }
}
