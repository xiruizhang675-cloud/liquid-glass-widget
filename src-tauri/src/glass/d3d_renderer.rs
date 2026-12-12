use crate::glass::params::{ActiveRipple, GlassParams};
use std::ffi::c_void;
use windows::core::{s, PCSTR, Result};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct3D::Fxc::D3DCompile;
use windows::Win32::Graphics::Direct3D::D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST;
use windows::Win32::Graphics::Direct3D11::{
    ID3D11Buffer, ID3D11Device, ID3D11DeviceContext, ID3D11PixelShader, ID3D11RenderTargetView,
    ID3D11SamplerState, ID3D11ShaderResourceView, ID3D11Texture2D, ID3D11VertexShader,
    D3D11_BIND_CONSTANT_BUFFER, D3D11_BIND_RENDER_TARGET, D3D11_BIND_SHADER_RESOURCE,
    D3D11_BUFFER_DESC, D3D11_COMPARISON_NEVER, D3D11_CPU_ACCESS_READ, D3D11_CPU_ACCESS_WRITE,
    D3D11_FILTER_MIN_MAG_MIP_LINEAR, D3D11_MAP_READ, D3D11_MAP_WRITE_DISCARD,
    D3D11_MAPPED_SUBRESOURCE, D3D11_SAMPLER_DESC, D3D11_TEXTURE2D_DESC,
    D3D11_TEXTURE_ADDRESS_CLAMP, D3D11_USAGE_DEFAULT, D3D11_USAGE_DYNAMIC, D3D11_USAGE_STAGING,
    D3D11_VIEWPORT,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::IDXGISwapChain1;

const SHADER_SOURCE: &str = include_str!("liquid_glass.hlsl");
const OVERSCAN_PAD_PX: u32 = 64;

#[repr(C)]
#[derive(Clone, Copy)]
struct GlassCBuffer {
    stage_info: [f32; 4],
    crop_info: [f32; 4],
    optics_a: [f32; 4],
    optics_b: [f32; 4],
    optics_c: [f32; 4],
    mouse_vel: [f32; 4],
    ripple: [f32; 4],
    shape_meta: [f32; 4],
    shape_rect: [[f32; 4]; 8],
    shape_style: [[f32; 4]; 8],
}

impl Default for GlassCBuffer {
    fn default() -> Self {
        Self {
            stage_info: [0.0; 4],
            crop_info: [0.0; 4],
            optics_a: [0.0; 4],
            optics_b: [0.0; 4],
            optics_c: [0.0; 4],
            mouse_vel: [0.0; 4],
            ripple: [0.0; 4],
            shape_meta: [0.0; 4],
            shape_rect: [[0.0; 4]; 8],
            shape_style: [[0.0; 4]; 8],
        }
    }
}

struct RenderTargetTex {
    tex: ID3D11Texture2D,
    rtv: ID3D11RenderTargetView,
    srv: ID3D11ShaderResourceView,
    width: u32,
    height: u32,
}

impl RenderTargetTex {
    fn new(device: &ID3D11Device, width: u32, height: u32) -> Result<Self> {
        unsafe {
            let w = width.max(1);
            let h = height.max(1);
            let desc = D3D11_TEXTURE2D_DESC {
                Width: w,
                Height: h,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_DEFAULT,
                BindFlags: (D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE).0 as u32,
                CPUAccessFlags: 0,
                MiscFlags: 0,
            };
            let mut tex: Option<ID3D11Texture2D> = None;
            device.CreateTexture2D(&desc, None, Some(&mut tex))?;
            let tex = tex.unwrap();

            let mut rtv: Option<ID3D11RenderTargetView> = None;
            device.CreateRenderTargetView(&tex, None, Some(&mut rtv))?;
            let rtv = rtv.unwrap();

            let mut srv: Option<ID3D11ShaderResourceView> = None;
            device.CreateShaderResourceView(&tex, None, Some(&mut srv))?;
            let srv = srv.unwrap();

            Ok(Self {
                tex,
                rtv,
                srv,
                width: w,
                height: h,
            })
        }
    }
}

pub struct D3dGlassRenderer {
    vs_fullscreen: ID3D11VertexShader,
    ps_crop: ID3D11PixelShader,
    ps_blur_h: ID3D11PixelShader,
    ps_blur_v: ID3D11PixelShader,
    ps_luma: ID3D11PixelShader,
    ps_glass: ID3D11PixelShader,
    sampler: ID3D11SamplerState,
    cbuffer: ID3D11Buffer,
    crop_rt: RenderTargetTex,
    blur_a: RenderTargetTex,
    blur_b: RenderTargetTex,
    luma_rt: RenderTargetTex,
    luma_staging: ID3D11Texture2D,
    backbuffer_rtv: Option<ID3D11RenderTargetView>,
    win_width: u32,
    win_height: u32,
    frame_counter: u64,
    pub smoothed_luminance: f32,
}

impl D3dGlassRenderer {
    pub fn new(
        device: &ID3D11Device,
        swap_chain: &IDXGISwapChain1,
        win_width: u32,
        win_height: u32,
    ) -> Result<Self> {
        unsafe {
            let vs_blob = compile_shader("vs_fullscreen", s!("vs_5_0"))?;
            let mut vs_fullscreen: Option<ID3D11VertexShader> = None;
            device.CreateVertexShader(
                std::slice::from_raw_parts(
                    vs_blob.GetBufferPointer() as *const u8,
                    vs_blob.GetBufferSize(),
                ),
                None,
                Some(&mut vs_fullscreen),
            )?;

            let ps_crop = create_ps(device, "ps_crop")?;
            let ps_blur_h = create_ps(device, "ps_blur_h")?;
            let ps_blur_v = create_ps(device, "ps_blur_v")?;
            let ps_luma = create_ps(device, "ps_luma")?;
            let ps_glass = create_ps(device, "ps_liquid_glass")?;

            let samp_desc = D3D11_SAMPLER_DESC {
                Filter: D3D11_FILTER_MIN_MAG_MIP_LINEAR,
                AddressU: D3D11_TEXTURE_ADDRESS_CLAMP,
                AddressV: D3D11_TEXTURE_ADDRESS_CLAMP,
                AddressW: D3D11_TEXTURE_ADDRESS_CLAMP,
                ComparisonFunc: D3D11_COMPARISON_NEVER,
                MaxLOD: f32::MAX,
                ..Default::default()
            };
            let mut sampler: Option<ID3D11SamplerState> = None;
            device.CreateSamplerState(&samp_desc, Some(&mut sampler))?;

            let cb_desc = D3D11_BUFFER_DESC {
                ByteWidth: std::mem::size_of::<GlassCBuffer>() as u32,
                Usage: D3D11_USAGE_DYNAMIC,
                BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
                CPUAccessFlags: D3D11_CPU_ACCESS_WRITE.0 as u32,
                ..Default::default()
            };
            let mut cbuffer: Option<ID3D11Buffer> = None;
            device.CreateBuffer(&cb_desc, None, Some(&mut cbuffer))?;

            let w = win_width.max(1);
            let h = win_height.max(1);
            let crop_w = w + OVERSCAN_PAD_PX * 2;
            let crop_h = h + OVERSCAN_PAD_PX * 2;

            let crop_rt = RenderTargetTex::new(device, crop_w, crop_h)?;
            let blur_a = RenderTargetTex::new(device, (crop_w / 2).max(1), (crop_h / 2).max(1))?;
            let blur_b = RenderTargetTex::new(device, (crop_w / 2).max(1), (crop_h / 2).max(1))?;
            let luma_rt = RenderTargetTex::new(device, 4, 4)?;

            let staging_desc = D3D11_TEXTURE2D_DESC {
                Width: 4,
                Height: 4,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut luma_staging: Option<ID3D11Texture2D> = None;
            device.CreateTexture2D(&staging_desc, None, Some(&mut luma_staging))?;

            let backbuffer_rtv = create_backbuffer_rtv(device, swap_chain)?;

            Ok(Self {
                vs_fullscreen: vs_fullscreen.unwrap(),
                ps_crop,
                ps_blur_h,
                ps_blur_v,
                ps_luma,
                ps_glass,
                sampler: sampler.unwrap(),
                cbuffer: cbuffer.unwrap(),
                crop_rt,
                blur_a,
                blur_b,
                luma_rt,
                luma_staging: luma_staging.unwrap(),
                backbuffer_rtv: Some(backbuffer_rtv),
                win_width: w,
                win_height: h,
                frame_counter: 0,
                smoothed_luminance: 0.35,
            })
        }
    }

    pub fn release_backbuffer(&mut self) {
        self.backbuffer_rtv = None;
    }

    pub fn recreate_targets(
        &mut self,
        device: &ID3D11Device,
        swap_chain: &IDXGISwapChain1,
        new_width: u32,
        new_height: u32,
    ) -> Result<()> {
        let w = new_width.max(1);
        let h = new_height.max(1);
        let crop_w = w + OVERSCAN_PAD_PX * 2;
        let crop_h = h + OVERSCAN_PAD_PX * 2;

        self.crop_rt = RenderTargetTex::new(device, crop_w, crop_h)?;
        self.blur_a = RenderTargetTex::new(device, (crop_w / 2).max(1), (crop_h / 2).max(1))?;
        self.blur_b = RenderTargetTex::new(device, (crop_w / 2).max(1), (crop_h / 2).max(1))?;
        self.backbuffer_rtv = Some(create_backbuffer_rtv(device, swap_chain)?);
        self.win_width = w;
        self.win_height = h;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn render(
        &mut self,
        ctx: &ID3D11DeviceContext,
        bg_srv: &ID3D11ShaderResourceView,
        win_rect: RECT,
        mon_rect: RECT,
        dpi_scale: f32,
        params: &GlassParams,
        mouse_local_px: (f32, f32),
        velocity_px: (f32, f32),
        ripple: Option<ActiveRipple>,
        time_sec: f32,
    ) -> Result<()> {
        let Some(ref back_rtv) = self.backbuffer_rtv else {
            return Ok(());
        };

        self.frame_counter += 1;

        let mon_w = (mon_rect.right - mon_rect.left).max(1) as f32;
        let mon_h = (mon_rect.bottom - mon_rect.top).max(1) as f32;
        let win_rel_x = (win_rect.left - mon_rect.left) as f32;
        let win_rel_y = (win_rect.top - mon_rect.top) as f32;

        let mut cb = GlassCBuffer::default();
        cb.stage_info = [
            self.win_width as f32,
            self.win_height as f32,
            OVERSCAN_PAD_PX as f32,
            dpi_scale,
        ];
        cb.crop_info = [win_rel_x, win_rel_y, mon_w, mon_h];
        cb.optics_a = [
            params.refraction,
            params.dispersion,
            params.blur_radius,
            params.bevel_width * dpi_scale,
        ];
        cb.optics_b = [
            params.specular,
            params.tint_alpha,
            params.vibrancy,
            params.smooth_k * dpi_scale,
        ];
        cb.optics_c = [
            params.shadow_strength,
            self.smoothed_luminance,
            time_sec,
            if params.adaptive_tint { 1.0 } else { 0.0 },
        ];
        cb.mouse_vel = [mouse_local_px.0, mouse_local_px.1, velocity_px.0, velocity_px.1];

        if let Some(rip) = ripple {
            let age = rip.started_at.elapsed().as_secs_f32();
            cb.ripple = [
                rip.x * dpi_scale,
                rip.y * dpi_scale,
                age,
                if age < 1.35 { rip.strength } else { 0.0 },
            ];
        }

        let count = params.shapes.len().min(8);
        cb.shape_meta = [count as f32, 1.0, 0.0, 0.0];
        for (i, s) in params.shapes.iter().take(8).enumerate() {
            let cx = (s.x + s.width * 0.5) * dpi_scale;
            let cy = (s.y + s.height * 0.5) * dpi_scale;
            let hw = (s.width * 0.5).max(1.0) * dpi_scale;
            let hh = (s.height * 0.5).max(1.0) * dpi_scale;
            cb.shape_rect[i] = [cx, cy, hw, hh];
            cb.shape_style[i] = [
                s.radius * dpi_scale,
                s.elevation,
                if s.active { 1.0 } else { 0.0 },
                if s.detached { 1.0 } else { 0.0 },
            ];
        }

        unsafe {
            ctx.IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            ctx.VSSetShader(&self.vs_fullscreen, None);
            ctx.PSSetSamplers(0, Some(&[Some(self.sampler.clone())]));

            let empty_srvs: [Option<ID3D11ShaderResourceView>; 2] = [None, None];

            // --- Pass 1: Crop background region around widget ---
            self.upload_cb(ctx, &cb)?;
            ctx.PSSetConstantBuffers(0, Some(&[Some(self.cbuffer.clone())]));
            ctx.PSSetShader(&self.ps_crop, None);
            set_viewport(ctx, self.crop_rt.width, self.crop_rt.height);
            ctx.OMSetRenderTargets(Some(&[Some(self.crop_rt.rtv.clone())]), None);
            ctx.PSSetShaderResources(0, Some(&[Some(bg_srv.clone()), None]));
            ctx.Draw(3, 0);
            ctx.PSSetShaderResources(0, Some(&empty_srvs));

            // --- Pass 2: Horizontal Blur (crop -> blur_a) ---
            cb.shape_meta[1] = 0.65;
            cb.shape_meta[2] = 1.0 / self.crop_rt.width as f32;
            cb.shape_meta[3] = 1.0 / self.crop_rt.height as f32;
            self.upload_cb(ctx, &cb)?;
            ctx.PSSetShader(&self.ps_blur_h, None);
            set_viewport(ctx, self.blur_a.width, self.blur_a.height);
            ctx.OMSetRenderTargets(Some(&[Some(self.blur_a.rtv.clone())]), None);
            ctx.PSSetShaderResources(0, Some(&[Some(self.crop_rt.srv.clone()), None]));
            ctx.Draw(3, 0);
            ctx.PSSetShaderResources(0, Some(&empty_srvs));

            // --- Pass 3: Vertical Blur (blur_a -> blur_b) ---
            cb.shape_meta[1] = 0.65;
            cb.shape_meta[2] = 1.0 / self.blur_a.width as f32;
            cb.shape_meta[3] = 1.0 / self.blur_a.height as f32;
            self.upload_cb(ctx, &cb)?;
            ctx.PSSetShader(&self.ps_blur_v, None);
            set_viewport(ctx, self.blur_b.width, self.blur_b.height);
            ctx.OMSetRenderTargets(Some(&[Some(self.blur_b.rtv.clone())]), None);
            ctx.PSSetShaderResources(0, Some(&[Some(self.blur_a.srv.clone()), None]));
            ctx.Draw(3, 0);
            ctx.PSSetShaderResources(0, Some(&empty_srvs));

            // --- Pass 3b: Second silky Kawase pass when blur_radius > 4.0 ---
            if params.blur_radius > 4.0 {
                cb.shape_meta[1] = 1.15;
                self.upload_cb(ctx, &cb)?;
                ctx.PSSetShader(&self.ps_blur_h, None);
                ctx.OMSetRenderTargets(Some(&[Some(self.blur_a.rtv.clone())]), None);
                ctx.PSSetShaderResources(0, Some(&[Some(self.blur_b.srv.clone()), None]));
                ctx.Draw(3, 0);
                ctx.PSSetShaderResources(0, Some(&empty_srvs));

                ctx.PSSetShader(&self.ps_blur_v, None);
                ctx.OMSetRenderTargets(Some(&[Some(self.blur_b.rtv.clone())]), None);
                ctx.PSSetShaderResources(0, Some(&[Some(self.blur_a.srv.clone()), None]));
                ctx.Draw(3, 0);
                ctx.PSSetShaderResources(0, Some(&empty_srvs));
            }

            // --- Pass 4: 4x4 Luminance Readback (~10Hz) for Adaptive Legibility ---
            if self.frame_counter % 6 == 0 {
                ctx.PSSetShader(&self.ps_luma, None);
                set_viewport(ctx, 4, 4);
                ctx.OMSetRenderTargets(Some(&[Some(self.luma_rt.rtv.clone())]), None);
                ctx.PSSetShaderResources(0, Some(&[Some(self.blur_b.srv.clone()), None]));
                ctx.Draw(3, 0);
                ctx.PSSetShaderResources(0, Some(&empty_srvs));
                ctx.OMSetRenderTargets(None, None);

                ctx.CopyResource(&self.luma_staging, &self.luma_rt.tex);
                let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                if ctx
                    .Map(&self.luma_staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                    .is_ok()
                {
                    let mut sum_luma = 0.0f32;
                    let base = mapped.pData as *const u8;
                    for y in 0..4usize {
                        let row = base.add(y * mapped.RowPitch as usize);
                        for x in 0..4usize {
                            let b = *row.add(x * 4) as f32 / 255.0;
                            let g = *row.add(x * 4 + 1) as f32 / 255.0;
                            let r = *row.add(x * 4 + 2) as f32 / 255.0;
                            sum_luma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
                        }
                    }
                    ctx.Unmap(&self.luma_staging, 0);
                    let target_luma = sum_luma / 16.0;
                    // Smooth damping to prevent text contrast flickering
                    self.smoothed_luminance += (target_luma - self.smoothed_luminance) * 0.22;
                }
            }

            // --- Pass 5: Main Liquid Glass SDF Composite -> SwapChain ---
            cb.optics_c[1] = self.smoothed_luminance;
            cb.shape_meta[0] = count as f32;
            self.upload_cb(ctx, &cb)?;
            ctx.PSSetShader(&self.ps_glass, None);
            set_viewport(ctx, self.win_width, self.win_height);
            ctx.ClearRenderTargetView(back_rtv, &[0.0, 0.0, 0.0, 0.0]);
            ctx.OMSetRenderTargets(Some(&[Some(back_rtv.clone())]), None);
            ctx.PSSetShaderResources(
                0,
                Some(&[Some(self.crop_rt.srv.clone()), Some(self.blur_b.srv.clone())]),
            );
            ctx.Draw(3, 0);
            ctx.PSSetShaderResources(0, Some(&empty_srvs));
        }

        Ok(())
    }

    fn upload_cb(&self, ctx: &ID3D11DeviceContext, cb: &GlassCBuffer) -> Result<()> {
        unsafe {
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            ctx.Map(&self.cbuffer, 0, D3D11_MAP_WRITE_DISCARD, 0, Some(&mut mapped))?;
            std::ptr::copy_nonoverlapping(
                cb as *const GlassCBuffer as *const c_void,
                mapped.pData,
                std::mem::size_of::<GlassCBuffer>(),
            );
            ctx.Unmap(&self.cbuffer, 0);
        }
        Ok(())
    }
}

fn create_backbuffer_rtv(
    device: &ID3D11Device,
    swap_chain: &IDXGISwapChain1,
) -> Result<ID3D11RenderTargetView> {
    unsafe {
        let backbuffer: ID3D11Texture2D = swap_chain.GetBuffer(0)?;
        let mut rtv: Option<ID3D11RenderTargetView> = None;
        device.CreateRenderTargetView(&backbuffer, None, Some(&mut rtv))?;
        Ok(rtv.unwrap())
    }
}

fn set_viewport(ctx: &ID3D11DeviceContext, w: u32, h: u32) {
    let vp = D3D11_VIEWPORT {
        TopLeftX: 0.0,
        TopLeftY: 0.0,
        Width: w as f32,
        Height: h as f32,
        MinDepth: 0.0,
        MaxDepth: 1.0,
    };
    unsafe {
        ctx.RSSetViewports(Some(&[vp]));
    }
}

fn compile_shader(
    entry: &str,
    target: PCSTR,
) -> Result<windows::Win32::Graphics::Direct3D::ID3DBlob> {
    let entry_c = std::ffi::CString::new(entry).unwrap();
    let mut code = None;
    let mut err_blob = None;
    unsafe {
        let res = D3DCompile(
            SHADER_SOURCE.as_ptr() as *const c_void,
            SHADER_SOURCE.len(),
            s!("liquid_glass.hlsl"),
            None,
            None,
            PCSTR(entry_c.as_ptr() as *const u8),
            target,
            0,
            0,
            &mut code,
            Some(&mut err_blob),
        );
        if let Err(e) = res {
            if let Some(blob) = err_blob {
                let msg = std::slice::from_raw_parts(
                    blob.GetBufferPointer() as *const u8,
                    blob.GetBufferSize(),
                );
                eprintln!("HLSL compile error ({entry}): {}", String::from_utf8_lossy(msg));
            }
            return Err(e);
        }
        Ok(code.unwrap())
    }
}

fn create_ps(device: &ID3D11Device, entry: &str) -> Result<ID3D11PixelShader> {
    let blob = compile_shader(entry, s!("ps_5_0"))?;
    unsafe {
        let mut ps: Option<ID3D11PixelShader> = None;
        device.CreatePixelShader(
            std::slice::from_raw_parts(
                blob.GetBufferPointer() as *const u8,
                blob.GetBufferSize(),
            ),
            None,
            Some(&mut ps),
        )?;
        Ok(ps.unwrap())
    }
}
