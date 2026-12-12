use windows::core::{Interface, Result};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_11_0};
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11ShaderResourceView,
    ID3D11Texture2D, D3D11_BIND_SHADER_RESOURCE, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
    D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory1, IDXGIOutput1, IDXGIOutputDuplication,
    DXGI_ERROR_ACCESS_LOST, DXGI_ERROR_INVALID_CALL, DXGI_ERROR_NOT_FOUND,
    DXGI_ERROR_WAIT_TIMEOUT, DXGI_OUTDUPL_FRAME_INFO,
};
use windows::Win32::Graphics::Gdi::HMONITOR;

pub enum CaptureOutcome {
    Updated,
    Unchanged,
    AccessLost,
}

pub struct DxgiDesktopCapture {
    pub monitor: HMONITOR,
    pub monitor_rect: RECT,
    pub monitor_width: u32,
    pub monitor_height: u32,
    pub gpu_name: String,
    pub device: ID3D11Device,
    pub context: ID3D11DeviceContext,
    duplication: IDXGIOutputDuplication,
    bg_copy_tex: ID3D11Texture2D,
    pub bg_copy_srv: ID3D11ShaderResourceView,
    pub has_valid_frame: bool,
}

impl DxgiDesktopCapture {
    /// Finds the exact DXGI adapter & output owning `target_monitor` (skipping virtual or
    /// inactive adapters), creates a D3D11 device on THAT exact adapter, and starts zero-copy
    /// DXGI Desktop Duplication.
    pub fn new(target_monitor: HMONITOR) -> Result<Self> {
        unsafe {
            let factory: IDXGIFactory1 = CreateDXGIFactory1()?;

            let mut matched: Option<(IDXGIAdapter1, IDXGIOutput1, RECT, String)> = None;
            let mut fallback: Option<(IDXGIAdapter1, IDXGIOutput1, RECT, String)> = None;

            let mut adapter_idx = 0u32;
            loop {
                let adapter = match factory.EnumAdapters1(adapter_idx) {
                    Ok(a) => a,
                    Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
                    Err(e) => return Err(e),
                };
                adapter_idx += 1;

                let adapter_desc = adapter.GetDesc1()?;
                let gpu_name = utf16_null_to_string(&adapter_desc.Description);

                let mut output_idx = 0u32;
                loop {
                    let output = match adapter.EnumOutputs(output_idx) {
                        Ok(o) => o,
                        Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
                        Err(e) => return Err(e),
                    };
                    output_idx += 1;

                    let desc = output.GetDesc()?;
                    if !desc.AttachedToDesktop.as_bool() {
                        continue;
                    }

                    let output1: IDXGIOutput1 = output.cast()?;
                    if desc.Monitor == target_monitor {
                        matched = Some((adapter.clone(), output1, desc.DesktopCoordinates, gpu_name.clone()));
                        break;
                    }
                    if fallback.is_none() {
                        fallback = Some((adapter.clone(), output1, desc.DesktopCoordinates, gpu_name.clone()));
                    }
                }

                if matched.is_some() {
                    break;
                }
            }

            let (adapter, output1, monitor_rect, gpu_name) = matched
                .or(fallback)
                .ok_or_else(|| windows::core::Error::from(DXGI_ERROR_NOT_FOUND))?;

            let monitor_width = (monitor_rect.right - monitor_rect.left).max(1) as u32;
            let monitor_height = (monitor_rect.bottom - monitor_rect.top).max(1) as u32;

            let feature_levels = [D3D_FEATURE_LEVEL_11_0];
            let mut device: Option<ID3D11Device> = None;
            let mut context: Option<ID3D11DeviceContext> = None;

            D3D11CreateDevice(
                &adapter,
                D3D_DRIVER_TYPE_UNKNOWN,
                None,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&feature_levels),
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;

            let device = device.unwrap();
            let context = context.unwrap();

            let duplication = output1.DuplicateOutput(&device)?;

            let tex_desc = D3D11_TEXTURE2D_DESC {
                Width: monitor_width,
                Height: monitor_height,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_DEFAULT,
                BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32,
                CPUAccessFlags: 0,
                MiscFlags: 0,
            };

            let mut bg_copy_tex: Option<ID3D11Texture2D> = None;
            device.CreateTexture2D(&tex_desc, None, Some(&mut bg_copy_tex))?;
            let bg_copy_tex = bg_copy_tex.unwrap();

            let mut bg_copy_srv: Option<ID3D11ShaderResourceView> = None;
            device.CreateShaderResourceView(&bg_copy_tex, None, Some(&mut bg_copy_srv))?;
            let bg_copy_srv = bg_copy_srv.unwrap();

            Ok(Self {
                monitor: target_monitor,
                monitor_rect,
                monitor_width,
                monitor_height,
                gpu_name,
                device,
                context,
                duplication,
                bg_copy_tex,
                bg_copy_srv,
                has_valid_frame: false,
            })
        }
    }

    /// Acquires the newest desktop frame directly in VRAM with zero CPU copy.
    /// Uses `timeout_ms = 0` for non-blocking polling during high-FPS animation,
    /// or small timeout when idle.
    pub fn acquire_frame(&mut self, timeout_ms: u32) -> Result<CaptureOutcome> {
        unsafe {
            let mut frame_info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut desktop_resource = None;

            match self
                .duplication
                .AcquireNextFrame(timeout_ms, &mut frame_info, &mut desktop_resource)
            {
                Ok(()) => {
                    if let Some(res) = desktop_resource {
                        if let Ok(desktop_tex) = res.cast::<ID3D11Texture2D>() {
                            self.context.CopyResource(&self.bg_copy_tex, &desktop_tex);
                            self.has_valid_frame = true;
                        }
                    }
                    let _ = self.duplication.ReleaseFrame();
                    Ok(CaptureOutcome::Updated)
                }
                Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => Ok(CaptureOutcome::Unchanged),
                Err(e)
                    if e.code() == DXGI_ERROR_ACCESS_LOST
                        || e.code() == DXGI_ERROR_INVALID_CALL =>
                {
                    Ok(CaptureOutcome::AccessLost)
                }
                Err(e) => Err(e),
            }
        }
    }
}

fn utf16_null_to_string(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}
