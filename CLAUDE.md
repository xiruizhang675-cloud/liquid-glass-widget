# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

LiquidGlassWidget (`v0.1.0-alpha.1`) is a **Windows-only** Tauri v2 desktop widget host. A transparent WebView renders the interactive UI while a separate native window underneath renders a physically simulated "liquid glass" material (DXGI desktop capture → D3D11 HLSL shader → DirectComposition swap chain). The first plugin is an SMTC music player. UI strings are Chinese.

## Commands

```bash
pnpm install                # frontend deps (pnpm is required; pnpm-lock.yaml + pnpm-workspace.yaml)
pnpm tauri dev              # start Vite (port 1420, strict) + Tauri app; start.bat does this too
pnpm build                  # tsc type-check (no emit) + vite build — frontend only
pnpm tauri build            # full release build + Windows installer
cd src-tauri && cargo check # Rust-only fast check
```

There is **no test suite and no linter** configured. `pnpm build` (strict `tsc`, `noUnusedLocals`/`noUnusedParameters`) is the frontend verification step.

Requirements: Node ≥ 20, pnpm ≥ 10, Rust `x86_64-pc-windows-msvc`, VS C++ Build Tools, Windows 10/11 SDK, WebView2.

## Architecture

### Native glass engine (`src-tauri/src/glass/`)

`GlassEngine::start` (glass/mod.rs) spawns a dedicated render thread ("liquid-glass-engine") that owns a `LiquidPipeline`:

- `dxgi_capture.rs` — DXGI Desktop Duplication on the exact adapter/output owning the window's `HMONITOR`; newest frame copied VRAM→VRAM only (`CopyResource`), no CPU readback. Self-heals by rebuilding the pipeline on `AccessLost` (UAC, lock screen, display switch).
- `d3d_renderer.rs` — runtime-compiled HLSL (`liquid_glass.hlsl`, embedded via `include_str!`). Passes: crop padded region → separable Kawase blur (×2 when `blur_radius > 4`) → 4×4 luminance readback every 6 frames (smoothed, drives adaptive text contrast) → SDF liquid-glass composite. Max 8 shapes.
- `dcomp_window.rs` — borderless `WS_EX_NOREDIRECTIONBITMAP | WS_EX_TRANSPARENT` DirectComposition underlay window, kept glued at the same screen rect and Z-order immediately beneath the Tauri main window.
- `eco_backdrop.rs` — Eco mode: pipeline is dropped entirely and the main window gets DWM acrylic via `SetWindowCompositionAttribute`.

The render loop runs in `run_engine_loop` (glass/mod.rs): it rereads params/shapes from `SharedState` each iteration, rebuilds the pipeline on monitor change or topmost toggle, computes drag velocity for inertial specular, and only re-renders when the desktop changed, window moved/resized, mouse moved, params are dirty, a ripple is active, or velocity is non-zero — otherwise sleeps to keep GPU/CPU near 0%.

### Frontend shell (`src/`)

- `components/LiquidIslandHost.tsx` is the shell. A requestAnimationFrame loop integrates springs and **directly mutates DOM styles via refs** (no React state per frame) while simultaneously pushing an `SdfShape[]` to Rust. React tree and native glass are animated in lockstep; the DOM is the source of truth for geometry.
- `core/appStore.ts` — Zustand store for glass params, view mode, preset, always-on-top, stats. Persists with a 350 ms debounce; `saveNow()` flushes after window drag.
- `core/glassBridge.ts` / `core/mediaBridge.ts` — thin wrappers over `invoke`/`listen`. All IPC goes through these.
- `core/widgetRegistry.ts` — plugin contract: `getLayout(viewMode)` returns `{width, height, radius}` (these drive both the React card and the native SDF shapes), `render(props)` returns the widget UI. `widgets/registerWidgets.tsx` registers active and planned (Phase 2) widgets.

### Media provider (`src-tauri/src/providers/media_smtc.rs`)

A polling thread around Windows `GlobalSystemMediaTransportControls`: waits up to 450 ms for a command, re-reads state after each command, otherwise polls and emits `provider://media` **only when a state signature changes** (includes position bucketed to 0.5 s). Playback position is extrapolated from `LastUpdatedTime` while playing. Thumbnails are chunk-read from the SMTC stream and cached as base64 data URLs — only positive hits are cached because players often attach artwork hundreds of ms late. Frontend falls back to the iTunes Search API if no cover arrives after 900 ms.

### IPC and persistence

Commands are declared in `lib.rs` (`invoke_handler`) and webview listeners in `glassBridge.ts` / `mediaBridge.ts`. Events: `glass://stats` (~8 Hz telemetry incl. FPS, GPU name, luminance → `isDarkBackdrop`), `glass://mode-changed`, `glass://screenshot-changed`, `app://toggle-settings`. Config persists to `%APPDATA%\com.liquidglass.widget\config.json` via `config_store.rs`; serde uses `camelCase` to match TypeScript types in `core/glassTypes.ts` / `core/mediaBridge.ts`. `screenshotMode` is always reset to `false` on startup.

## Critical invariants

- **Shapes have a single writer.** `GlassEngine::update_params` deliberately preserves live `shapes` and only `update_shapes` sets live geometry — never rely on `update_glass_params` to move glass. Shapes are logical CSS px relative to the window client area; Rust multiplies them by DPI scale.
- The frontend only pushes shapes when `glass.mode === 'liquid'`; switching back from Eco re-pushes the latest shapes and params (see the effect in `LiquidIslandHost.tsx`).
- **Self-capture avoidance:** in Liquid mode both windows set `WDA_EXCLUDEFROMCAPTURE` so the app does not capture itself into a feedback loop. Screenshot mode freezes DXGI acquisition and disables the exclusion so external screenshots work. Preserve this pairing when touching capture/display-affinity code.
- The main window is `transparent, decorations:false, resizable:false`; its size is managed at runtime by `resize_stage_window` to a stage that reserves the right-side settings-orb lane and the settings drawer. Layout constants (`PAD_X`, `PAD_TOP`, `PAD_BOTTOM`, drawer size) in `LiquidIslandHost.tsx` and widget `getLayout` values must stay consistent with the rendered DOM.
- To add a Tauri window API on the frontend, add the corresponding permission to `src-tauri/capabilities/default.json`; `withGlobalTauri` is off, so import from `@tauri-apps/api`.
- Editing `liquid_glass.hlsl` triggers a Rust rebuild (embedded with `include_str!`), not frontend HMR. Vite ignores `src-tauri/**`.
- Keep Rust `#[serde(rename_all = "camelCase")]` structs and their TS interfaces in `src/core/` in sync — the IPC boundary has no runtime validation.
