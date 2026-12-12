pub mod d3d_renderer;
pub mod dcomp_window;
pub mod dxgi_capture;
pub mod eco_backdrop;
pub mod params;

use d3d_renderer::D3dGlassRenderer;
use dcomp_window::DCompUnderlayWindow;
use dxgi_capture::{CaptureOutcome, DxgiDesktopCapture};
use parking_lot::Mutex;
use params::{ActiveRipple, EngineMode, GlassParams, GlassStats, RippleInput, SdfShape};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, WebviewWindow};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Dxgi::DXGI_PRESENT;
use windows::Win32::Graphics::Gdi::{MonitorFromWindow, HMONITOR, MONITOR_DEFAULTTONEAREST};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetWindowRect, IsIconic, IsWindowVisible, SetWindowDisplayAffinity,
    WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
};

struct SharedState {
    params: GlassParams,
    ripple: Option<ActiveRipple>,
    stats: GlassStats,
    dirty_params: bool,
    topmost: bool,
    shutdown: bool,
}

pub struct GlassEngine {
    shared: Arc<Mutex<SharedState>>,
    _thread: Option<JoinHandle<()>>,
}

impl GlassEngine {
    pub fn start(
        app_handle: AppHandle,
        main_window: WebviewWindow,
        initial_params: GlassParams,
        initial_topmost: bool,
    ) -> Self {
        let hwnd_raw = main_window
            .hwnd()
            .map(|h| h.0 as isize)
            .unwrap_or(0);

        let shared = Arc::new(Mutex::new(SharedState {
            params: initial_params,
            ripple: None,
            stats: GlassStats::default(),
            dirty_params: true,
            topmost: initial_topmost,
            shutdown: false,
        }));

        let shared_bg = Arc::clone(&shared);
        let handle = std::thread::Builder::new()
            .name("liquid-glass-engine".into())
            .spawn(move || {
                run_engine_loop(app_handle, hwnd_raw, shared_bg);
            })
            .ok();

        Self {
            shared,
            _thread: handle,
        }
    }

    pub fn get_params(&self) -> GlassParams {
        self.shared.lock().params.clone()
    }

    /// Updates optical material parameters while strictly preserving live SDF geometry.
    /// Live geometry is exclusively written by `update_shapes` so preset/slider updates
    /// can never clobber active widget positions or misalign glass frames with foreground UI.
    pub fn update_params(&self, mut params: GlassParams) {
        let mut s = self.shared.lock();
        if !s.params.shapes.is_empty() {
            params.shapes = std::mem::take(&mut s.params.shapes);
        }
        s.params = params;
        s.dirty_params = true;
    }

    pub fn update_shapes(&self, shapes: Vec<SdfShape>) {
        let mut s = self.shared.lock();
        s.params.shapes = shapes;
        s.dirty_params = true;
    }

    pub fn trigger_ripple(&self, input: RippleInput) {
        let mut s = self.shared.lock();
        s.ripple = Some(ActiveRipple {
            x: input.x,
            y: input.y,
            strength: input.strength.clamp(0.0, 2.0),
            started_at: Instant::now(),
        });
        s.dirty_params = true;
    }

    pub fn toggle_mode(&self) -> EngineMode {
        let mut s = self.shared.lock();
        let next = match s.params.mode {
            EngineMode::Liquid => EngineMode::Eco,
            EngineMode::Eco => EngineMode::Liquid,
        };
        s.params.mode = next;
        s.dirty_params = true;
        next
    }

    pub fn toggle_screenshot_mode(&self) -> bool {
        let mut s = self.shared.lock();
        s.params.screenshot_mode = !s.params.screenshot_mode;
        s.dirty_params = true;
        s.params.screenshot_mode
    }

    pub fn set_topmost(&self, topmost: bool) {
        let mut s = self.shared.lock();
        s.topmost = topmost;
        s.dirty_params = true;
    }

    pub fn get_stats(&self) -> GlassStats {
        self.shared.lock().stats.clone()
    }
}

impl Drop for GlassEngine {
    fn drop(&mut self) {
        self.shared.lock().shutdown = true;
    }
}

struct LiquidPipeline {
    capture: DxgiDesktopCapture,
    underlay: DCompUnderlayWindow,
    renderer: D3dGlassRenderer,
}

fn apply_main_window_flags_sync(
    app_handle: &AppHandle,
    main_hwnd_raw: isize,
    eco_acrylic: bool,
    exclude_capture: bool,
) {
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let _ = app_handle.run_on_main_thread(move || {
        let hwnd = HWND(main_hwnd_raw as *mut std::ffi::c_void);
        eco_backdrop::set_eco_dwm_acrylic(hwnd, eco_acrylic);
        unsafe {
            let affinity = if exclude_capture {
                WDA_EXCLUDEFROMCAPTURE
            } else {
                WDA_NONE
            };
            let _ = SetWindowDisplayAffinity(hwnd, affinity);
        }
        let _ = tx.send(());
    });
    let _ = rx.recv_timeout(Duration::from_millis(200));
}

fn apply_main_window_flags(
    app_handle: &AppHandle,
    main_hwnd_raw: isize,
    eco_acrylic: bool,
    exclude_capture: bool,
) {
    let app = app_handle.clone();
    let _ = app_handle.run_on_main_thread(move || {
        let hwnd = HWND(main_hwnd_raw as *mut std::ffi::c_void);
        eco_backdrop::set_eco_dwm_acrylic(hwnd, eco_acrylic);
        unsafe {
            let affinity = if exclude_capture {
                WDA_EXCLUDEFROMCAPTURE
            } else {
                WDA_NONE
            };
            let _ = SetWindowDisplayAffinity(hwnd, affinity);
        }
        let _ = app;
    });
}

fn run_engine_loop(app_handle: AppHandle, main_hwnd_raw: isize, shared: Arc<Mutex<SharedState>>) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    let main_hwnd = HWND(main_hwnd_raw as *mut std::ffi::c_void);
    let started_at = Instant::now();

    let mut pipeline: Option<LiquidPipeline> = None;
    let mut applied_mode: Option<EngineMode> = None;
    let mut applied_screenshot: Option<bool> = None;
    let mut applied_topmost: bool = true;

    let mut last_rect = RECT::default();
    let mut last_mouse = (0.0f32, 0.0f32);
    let mut vel_smoothed = (0.0f32, 0.0f32);
    let mut last_frame_time = Instant::now();
    let mut last_stats_emit = Instant::now();
    let mut frames_since_stats = 0u32;
    let mut retry_after = Instant::now();

    loop {
        let (params, ripple, topmost, dirty_params, shutdown) = {
            let mut s = shared.lock();
            let dirty = s.dirty_params;
            s.dirty_params = false;
            (s.params.clone(), s.ripple, s.topmost, dirty, s.shutdown)
        };

        if shutdown {
            break;
        }

        // Handle Eco vs Liquid mode transitions cleanly
        let mode_changed = applied_mode != Some(params.mode);
        let screenshot_changed = applied_screenshot != Some(params.screenshot_mode);

        if params.mode == EngineMode::Eco {
            if pipeline.is_some() || mode_changed {
                pipeline = None; // Releases DXGI duplication + D3D11 + DComp underlay immediately!
                apply_main_window_flags(&app_handle, main_hwnd_raw, true, false);
                applied_mode = Some(EngineMode::Eco);
                applied_screenshot = Some(params.screenshot_mode);

                let stats = {
                    let mut s = shared.lock();
                    s.stats.mode = EngineMode::Eco;
                    s.stats.fps = 0.0;
                    s.stats.active_gpu_name = "DWM Native Backdrop (Eco)".to_string();
                    s.stats.capture_active = false;
                    s.stats.screenshot_mode = false;
                    s.stats.last_error = None;
                    s.stats.clone()
                };
                let _ = app_handle.emit("glass://stats", &stats);
            }
            std::thread::sleep(Duration::from_millis(60));
            continue;
        }

        // --- LIQUID MODE ---
        if mode_changed || screenshot_changed {
            let exclude = !params.screenshot_mode;
            apply_main_window_flags(&app_handle, main_hwnd_raw, false, exclude);
            if let Some(ref mut p) = pipeline {
                p.underlay.set_exclude_from_capture(exclude);
            }
            applied_mode = Some(EngineMode::Liquid);
            applied_screenshot = Some(params.screenshot_mode);
        }

        if topmost != applied_topmost {
            // Switch topmost band in-place without destroying the DXGI pipeline or frozen backdrop!
            if let Some(ref mut p) = pipeline {
                p.underlay.set_topmost(main_hwnd, topmost);
            }
            applied_topmost = topmost;
        }

        // Check main window visibility & geometry
        let (is_visible, win_rect, dpi_scale, current_hmon) = unsafe {
            let vis = IsWindowVisible(main_hwnd).as_bool() && !IsIconic(main_hwnd).as_bool();
            let mut r = RECT::default();
            let _ = GetWindowRect(main_hwnd, &mut r);
            let dpi = GetDpiForWindow(main_hwnd);
            let scale = if dpi == 0 { 1.0 } else { dpi as f32 / 96.0 };
            let hmon: HMONITOR = MonitorFromWindow(main_hwnd, MONITOR_DEFAULTTONEAREST);
            (vis, r, scale, hmon)
        };

        if !is_visible {
            if let Some(ref mut p) = pipeline {
                p.underlay.pump_messages();
                p.underlay.sync_behind(main_hwnd, win_rect, false);
            }
            std::thread::sleep(Duration::from_millis(50));
            continue;
        }

        // Rebuild pipeline if missing or dragged onto a different monitor
        let need_rebuild = match pipeline {
            None => true,
            Some(ref p) => p.capture.monitor != current_hmon,
        };

        if need_rebuild {
            if Instant::now() < retry_after {
                std::thread::sleep(Duration::from_millis(40));
                continue;
            }
            pipeline = None;

            // If rebuilding while screenshot_mode is active, briefly re-enable exclusion for one
            // DWM frame so the fresh initial backdrop snapshot NEVER photographs our own text/UI!
            let temp_hide_for_clean_snap = params.screenshot_mode;
            if temp_hide_for_clean_snap {
                apply_main_window_flags_sync(&app_handle, main_hwnd_raw, false, true);
                std::thread::sleep(Duration::from_millis(35));
            }

            match build_liquid_pipeline(current_hmon, win_rect, topmost, true) {
                Ok(mut new_pipe) => {
                    if temp_hide_for_clean_snap {
                        new_pipe.underlay.set_exclude_from_capture(false);
                        apply_main_window_flags(&app_handle, main_hwnd_raw, false, false);
                    }
                    let mut s = shared.lock();
                    s.stats.mode = EngineMode::Liquid;
                    s.stats.active_gpu_name = new_pipe.capture.gpu_name.clone();
                    s.stats.monitor_width = new_pipe.capture.monitor_width;
                    s.stats.monitor_height = new_pipe.capture.monitor_height;
                    s.stats.capture_active = !params.screenshot_mode;
                    s.stats.last_error = None;
                    pipeline = Some(new_pipe);
                    last_rect = win_rect;
                }
                Err(err) => {
                    if temp_hide_for_clean_snap {
                        apply_main_window_flags(&app_handle, main_hwnd_raw, false, false);
                    }
                    let msg = format!("DXGI init failed (retrying): {err}");
                    let stats = {
                        let mut s = shared.lock();
                        s.stats.capture_active = false;
                        s.stats.last_error = Some(msg);
                        s.stats.clone()
                    };
                    let _ = app_handle.emit("glass://stats", &stats);
                    retry_after = Instant::now() + Duration::from_millis(500);
                    std::thread::sleep(Duration::from_millis(50));
                    continue;
                }
            }
        }

        let Some(ref mut pipe) = pipeline else {
            continue;
        };

        pipe.underlay.pump_messages();

        // Sync underlay window position & Z-order right beneath main_hwnd
        let size_changed = pipe.underlay.sync_behind(main_hwnd, win_rect, true);
        if size_changed {
            let new_w = (win_rect.right - win_rect.left).max(1) as u32;
            let new_h = (win_rect.bottom - win_rect.top).max(1) as u32;
            pipe.renderer.release_backbuffer();
            if pipe.underlay.resize_swap_chain(new_w, new_h).is_ok() {
                let _ = pipe.renderer.recreate_targets(
                    &pipe.capture.device,
                    &pipe.underlay.swap_chain,
                    new_w,
                    new_h,
                );
            }
        }

        // Compute window drag velocity for inertial specular lighting
        let dt = last_frame_time.elapsed().as_secs_f32().clamp(0.001, 0.1);
        last_frame_time = Instant::now();
        let win_moved = win_rect.left != last_rect.left || win_rect.top != last_rect.top;
        let inst_vx = (win_rect.left - last_rect.left) as f32 / dt * 0.016;
        let inst_vy = (win_rect.top - last_rect.top) as f32 / dt * 0.016;
        vel_smoothed.0 = vel_smoothed.0 * 0.80 + inst_vx * 0.20;
        vel_smoothed.1 = vel_smoothed.1 * 0.80 + inst_vy * 0.20;
        last_rect = win_rect;

        // Live global cursor position relative to widget top-left (physical px)
        let mouse_local = unsafe {
            let mut pt = POINT::default();
            if GetCursorPos(&mut pt).is_ok() {
                ((pt.x - win_rect.left) as f32, (pt.y - win_rect.top) as f32)
            } else {
                last_mouse
            }
        };
        let mouse_moved = (mouse_local.0 - last_mouse.0).abs() > 0.5
            || (mouse_local.1 - last_mouse.1).abs() > 0.5;
        last_mouse = mouse_local;

        // Acquire latest desktop texture in VRAM (paused during screenshot_mode to freeze clean backdrop)
        let mut frame_updated = false;
        if !params.screenshot_mode {
            let timeout = if pipe.capture.has_valid_frame { 0 } else { 32 };
            match pipe.capture.acquire_frame(timeout) {
                Ok(CaptureOutcome::Updated) => {
                    frame_updated = true;
                }
                Ok(CaptureOutcome::Unchanged) => {}
                Ok(CaptureOutcome::AccessLost) | Err(_) => {
                    // Self-heal on UAC / lock screen / display switch
                    pipeline = None;
                    retry_after = Instant::now() + Duration::from_millis(200);
                    continue;
                }
            }
        }

        let ripple_active = ripple
            .map(|r| r.started_at.elapsed().as_secs_f32() < 1.35)
            .unwrap_or(false);
        let vel_active = vel_smoothed.0.abs() > 0.15 || vel_smoothed.1.abs() > 0.15;

        let should_render = !pipe.capture.has_valid_frame
            || frame_updated
            || win_moved
            || size_changed
            || mouse_moved
            || dirty_params
            || ripple_active
            || vel_active
            || mode_changed
            || screenshot_changed;

        if should_render && pipe.capture.has_valid_frame {
            let time_sec = started_at.elapsed().as_secs_f32();
            if pipe
                .renderer
                .render(
                    &pipe.capture.context,
                    &pipe.capture.bg_copy_srv,
                    win_rect,
                    pipe.capture.monitor_rect,
                    dpi_scale,
                    &params,
                    mouse_local,
                    vel_smoothed,
                    ripple,
                    time_sec,
                )
                .is_ok()
            {
                unsafe {
                    let _ = pipe.underlay.swap_chain.Present(1, DXGI_PRESENT(0));
                }
                frames_since_stats += 1;
            }
        } else {
            // Truly static desktop & widget: sleep gently so GPU/CPU load drops to ~0%
            std::thread::sleep(Duration::from_millis(12));
        }

        // Emit live telemetry & adaptive luminance to frontend (~8Hz)
        let stats_elapsed = last_stats_emit.elapsed().as_secs_f32();
        if stats_elapsed >= 0.14 {
            let fps = frames_since_stats as f32 / stats_elapsed;
            frames_since_stats = 0;
            last_stats_emit = Instant::now();

            let luma = pipe.renderer.smoothed_luminance;
            let stats = {
                let mut s = shared.lock();
                s.stats.mode = EngineMode::Liquid;
                s.stats.fps = (fps * 10.0).round() / 10.0;
                s.stats.avg_luminance = (luma * 1000.0).round() / 1000.0;
                s.stats.is_dark_backdrop = luma < 0.56;
                s.stats.capture_active = pipe.capture.has_valid_frame && !params.screenshot_mode;
                s.stats.screenshot_mode = params.screenshot_mode;
                s.stats.clone()
            };
            let _ = app_handle.emit("glass://stats", &stats);
        }
    }

    // Clean shutdown
    drop(pipeline);
    apply_main_window_flags(&app_handle, main_hwnd_raw, false, false);
    unsafe {
        CoUninitialize();
    }
}

fn build_liquid_pipeline(
    hmon: HMONITOR,
    win_rect: RECT,
    topmost: bool,
    exclude_from_capture: bool,
) -> windows::core::Result<LiquidPipeline> {
    let mut capture = DxgiDesktopCapture::new(hmon)?;
    let underlay = DCompUnderlayWindow::new(
        &capture.device,
        win_rect,
        topmost,
        exclude_from_capture,
    )?;
    let renderer = D3dGlassRenderer::new(
        &capture.device,
        &underlay.swap_chain,
        underlay.width,
        underlay.height,
    )?;
    // Grab an initial desktop frame immediately (up to 60ms wait) so first paint is never black
    let _ = capture.acquire_frame(60);
    Ok(LiquidPipeline {
        capture,
        underlay,
        renderer,
    })
}
