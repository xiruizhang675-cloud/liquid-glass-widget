use std::sync::Once;
use windows::core::{w, Interface, Result};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Direct3D11::ID3D11Device;
use windows::Win32::Graphics::DirectComposition::{
    DCompositionCreateDevice, IDCompositionDevice, IDCompositionTarget, IDCompositionVisual,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_ALPHA_MODE_PREMULTIPLIED, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC,
};
use windows::Win32::Graphics::Dxgi::{
    IDXGIDevice, IDXGIFactory2, IDXGISwapChain1, DXGI_SCALING_STRETCH,
    DXGI_SWAP_CHAIN_DESC1, DXGI_SWAP_CHAIN_FLAG, DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL,
    DXGI_USAGE_RENDER_TARGET_OUTPUT,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetWindow, PeekMessageW,
    RegisterClassExW, SetWindowDisplayAffinity, SetWindowPos, ShowWindow, TranslateMessage,
    CS_HREDRAW, CS_VREDRAW, GW_HWNDNEXT, HWND_NOTOPMOST, HWND_TOPMOST, MSG, PM_REMOVE,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSENDCHANGING, SWP_NOSIZE, SW_HIDE, SW_SHOWNOACTIVATE,
    WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WNDCLASSEXW, WS_EX_NOACTIVATE, WS_EX_NOREDIRECTIONBITMAP,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

static REGISTER_CLASS: Once = Once::new();
const CLASS_NAME: windows::core::PCWSTR = w!("LiquidGlassCompanionUnderlay");

unsafe extern "system" fn underlay_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

pub struct DCompUnderlayWindow {
    pub hwnd: HWND,
    pub dcomp_device: IDCompositionDevice,
    _dcomp_target: IDCompositionTarget,
    _dcomp_visual: IDCompositionVisual,
    pub swap_chain: IDXGISwapChain1,
    pub width: u32,
    pub height: u32,
    last_rect: RECT,
    visible: bool,
    excluded_from_capture: bool,
}

impl DCompUnderlayWindow {
    pub fn new(
        device: &ID3D11Device,
        initial_rect: RECT,
        topmost: bool,
        exclude_from_capture: bool,
    ) -> Result<Self> {
        unsafe {
            let hinstance = GetModuleHandleW(None)?;
            REGISTER_CLASS.call_once(|| {
                let wc = WNDCLASSEXW {
                    cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                    style: CS_HREDRAW | CS_VREDRAW,
                    lpfnWndProc: Some(underlay_wnd_proc),
                    hInstance: hinstance.into(),
                    lpszClassName: CLASS_NAME,
                    ..Default::default()
                };
                let _ = RegisterClassExW(&wc);
            });

            let width = (initial_rect.right - initial_rect.left).max(1) as u32;
            let height = (initial_rect.bottom - initial_rect.top).max(1) as u32;

            let mut ex_style = WS_EX_NOREDIRECTIONBITMAP
                | WS_EX_TRANSPARENT
                | WS_EX_NOACTIVATE
                | WS_EX_TOOLWINDOW;
            if topmost {
                ex_style |= WS_EX_TOPMOST;
            }

            let hwnd = CreateWindowExW(
                ex_style,
                CLASS_NAME,
                w!("LiquidGlassUnderlay"),
                WS_POPUP,
                initial_rect.left,
                initial_rect.top,
                width as i32,
                height as i32,
                None,
                None,
                hinstance,
                None,
            )?;

            if exclude_from_capture {
                let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
            }

            let dxgi_device: IDXGIDevice = device.cast()?;
            let dxgi_adapter = dxgi_device.GetAdapter()?;
            let dxgi_factory: IDXGIFactory2 = dxgi_adapter.GetParent()?;

            let sc_desc = DXGI_SWAP_CHAIN_DESC1 {
                Width: width,
                Height: height,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                Stereo: false.into(),
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
                BufferCount: 2,
                Scaling: DXGI_SCALING_STRETCH,
                SwapEffect: DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL,
                AlphaMode: DXGI_ALPHA_MODE_PREMULTIPLIED,
                Flags: 0,
            };

            let swap_chain = dxgi_factory.CreateSwapChainForComposition(device, &sc_desc, None)?;

            let dcomp_device: IDCompositionDevice = DCompositionCreateDevice(&dxgi_device)?;
            let dcomp_target = dcomp_device.CreateTargetForHwnd(hwnd, true)?;
            let dcomp_visual = dcomp_device.CreateVisual()?;
            dcomp_visual.SetContent(&swap_chain)?;
            dcomp_target.SetRoot(&dcomp_visual)?;
            dcomp_device.Commit()?;

            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);

            Ok(Self {
                hwnd,
                dcomp_device,
                _dcomp_target: dcomp_target,
                _dcomp_visual: dcomp_visual,
                swap_chain,
                width,
                height,
                last_rect: initial_rect,
                visible: true,
                excluded_from_capture: exclude_from_capture,
            })
        }
    }

    pub fn pump_messages(&self) {
        unsafe {
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    /// Keeps the companion glass window glued immediately beneath `main_hwnd` at the exact
    /// same screen rectangle. Returns `true` if size changed (caller should resize swapchain).
    pub fn sync_behind(&mut self, main_hwnd: HWND, target_rect: RECT, should_show: bool) -> bool {
        unsafe {
            if !should_show {
                if self.visible {
                    let _ = ShowWindow(self.hwnd, SW_HIDE);
                    self.visible = false;
                }
                return false;
            }

            if !self.visible {
                let _ = ShowWindow(self.hwnd, SW_SHOWNOACTIVATE);
                self.visible = true;
            }

            let w = (target_rect.right - target_rect.left).max(1) as u32;
            let h = (target_rect.bottom - target_rect.top).max(1) as u32;
            let pos_or_size_changed = target_rect.left != self.last_rect.left
                || target_rect.top != self.last_rect.top
                || target_rect.right != self.last_rect.right
                || target_rect.bottom != self.last_rect.bottom;

            let size_changed = w != self.width || h != self.height;

            // Only touch Win32 SetWindowPos if geometry moved OR Z-order drifted away from main_hwnd
            if pos_or_size_changed {
                let _ = SetWindowPos(
                    self.hwnd,
                    main_hwnd,
                    target_rect.left,
                    target_rect.top,
                    w as i32,
                    h as i32,
                    SWP_NOACTIVATE | SWP_NOSENDCHANGING,
                );
                self.last_rect = target_rect;
            } else {
                let next_below_main = GetWindow(main_hwnd, GW_HWNDNEXT).unwrap_or_default();
                if next_below_main != self.hwnd {
                    let _ = SetWindowPos(
                        self.hwnd,
                        main_hwnd,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOACTIVATE | SWP_NOSENDCHANGING | SWP_NOMOVE | SWP_NOSIZE,
                    );
                }
            }

            size_changed
        }
    }

    pub fn set_exclude_from_capture(&mut self, exclude: bool) {
        if self.excluded_from_capture == exclude {
            return;
        }
        unsafe {
            let affinity = if exclude {
                WDA_EXCLUDEFROMCAPTURE
            } else {
                WDA_NONE
            };
            let _ = SetWindowDisplayAffinity(self.hwnd, affinity);
            self.excluded_from_capture = exclude;
        }
    }

    /// Switches topmost band in-place without destroying the D3D11/DXGI pipeline
    /// (preserves frozen backdrop cleanly during screenshot/recording mode).
    pub fn set_topmost(&mut self, main_hwnd: HWND, topmost: bool) {
        unsafe {
            let band = if topmost {
                HWND_TOPMOST
            } else {
                HWND_NOTOPMOST
            };
            let _ = SetWindowPos(
                self.hwnd,
                band,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOSENDCHANGING,
            );
            // Immediately re-pin directly beneath main_hwnd
            let _ = SetWindowPos(
                self.hwnd,
                main_hwnd,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOSENDCHANGING,
            );
        }
    }

    pub fn resize_swap_chain(&mut self, new_width: u32, new_height: u32) -> Result<()> {
        unsafe {
            self.swap_chain.ResizeBuffers(
                0,
                new_width.max(1),
                new_height.max(1),
                DXGI_FORMAT_B8G8R8A8_UNORM,
                DXGI_SWAP_CHAIN_FLAG(0),
            )?;
            self.width = new_width.max(1);
            self.height = new_height.max(1);
            self.dcomp_device.Commit()?;
            Ok(())
        }
    }
}

impl Drop for DCompUnderlayWindow {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.hwnd);
        }
    }
}
