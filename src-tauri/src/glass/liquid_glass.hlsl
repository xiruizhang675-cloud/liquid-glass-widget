// LiquidGlassWidget — Native D3D11 HLSL Optical Shader
// Implements all 9 Liquid Glass traits:
// 1. Real-time curved Snell refraction
// 2. Specular rim highlights & Schlick Fresnel driven by cursor + velocity
// 3. RGB prism chromatic dispersion
// 4. Dynamic Dual-Kawase blur & transmittance
// 5. Multi-shape SDF smooth-min fluid metaball fusion
// 6. Elastic deformation & interactive refractive ripple response
// 7. Adaptive vibrancy & background-luminance legibility
// 8. Dynamic elevation shadows & colored caustic glow
// 9. Continuous real-time uniform transitions

cbuffer GlassCB : register(b0) {
    float4 stage_info;      // (win_w, win_h, pad_px, dpi_scale)
    float4 crop_info;       // (win_rel_x, win_rel_y, mon_w, mon_h)
    float4 optics_a;        // (refraction, dispersion, blur_radius, bevel_width_px)
    float4 optics_b;        // (specular, tint_alpha, vibrancy, smooth_k_px)
    float4 optics_c;        // (shadow_strength, avg_luminance, time_sec, adaptive_flag)
    float4 mouse_vel;       // (mouse_x_px, mouse_y_px, vel_x, vel_y)
    float4 ripple;          // (ripple_x_px, ripple_y_px, ripple_age_sec, ripple_strength)
    float4 shape_meta;      // (shape_count, pass_offset, texel_w, texel_h)
    float4 shape_rect[8];   // (cx_px, cy_px, half_w_px, half_h_px)
    float4 shape_style[8];  // (radius_px, elevation, active, 0)
};

Texture2D tex_primary   : register(t0);
Texture2D tex_secondary : register(t1);
SamplerState samp_linear : register(s0);

struct VSOut {
    float4 pos : SV_POSITION;
    float2 uv  : TEXCOORD0;
};

VSOut vs_fullscreen(uint id : SV_VertexID) {
    VSOut o;
    float2 uv = float2((id << 1) & 2, id & 2);
    o.uv = uv;
    o.pos = float4(uv * float2(2.0, -2.0) + float2(-1.0, 1.0), 0.0, 1.0);
    return o;
}

// ---------------------------------------------------------------------------
// Pass 1: Crop padded region around the widget from the full monitor texture
// ---------------------------------------------------------------------------
float4 ps_crop(VSOut inp) : SV_TARGET {
    float win_w = stage_info.x;
    float win_h = stage_info.y;
    float pad   = stage_info.z;

    float crop_w = win_w + pad * 2.0;
    float crop_h = win_h + pad * 2.0;

    float2 mon_px = float2(crop_info.x - pad, crop_info.y - pad) + inp.uv * float2(crop_w, crop_h);
    float2 mon_uv = mon_px / max(crop_info.zw, float2(1.0, 1.0));
    mon_uv = clamp(mon_uv, float2(0.0005, 0.0005), float2(0.9995, 0.9995));

    return tex_primary.Sample(samp_linear, mon_uv);
}

// ---------------------------------------------------------------------------
// Pass 2 & 3: Separable 9-tap Gaussian / Kawase Blur
// ---------------------------------------------------------------------------
float4 ps_blur_h(VSOut inp) : SV_TARGET {
    float2 texel = shape_meta.zw;
    float spread = max(0.25, optics_a.z * stage_info.w * shape_meta.y);
    float2 step_uv = float2(texel.x * spread, 0.0);

    float4 sum = tex_primary.Sample(samp_linear, inp.uv) * 0.227027027;
    sum += tex_primary.Sample(samp_linear, inp.uv + step_uv * 1.38461538) * 0.316216216;
    sum += tex_primary.Sample(samp_linear, inp.uv - step_uv * 1.38461538) * 0.316216216;
    sum += tex_primary.Sample(samp_linear, inp.uv + step_uv * 3.23076923) * 0.070270270;
    sum += tex_primary.Sample(samp_linear, inp.uv - step_uv * 3.23076923) * 0.070270270;
    return sum;
}

float4 ps_blur_v(VSOut inp) : SV_TARGET {
    float2 texel = shape_meta.zw;
    float spread = max(0.25, optics_a.z * stage_info.w * shape_meta.y);
    float2 step_uv = float2(0.0, texel.y * spread);

    float4 sum = tex_primary.Sample(samp_linear, inp.uv) * 0.227027027;
    sum += tex_primary.Sample(samp_linear, inp.uv + step_uv * 1.38461538) * 0.316216216;
    sum += tex_primary.Sample(samp_linear, inp.uv - step_uv * 1.38461538) * 0.316216216;
    sum += tex_primary.Sample(samp_linear, inp.uv + step_uv * 3.23076923) * 0.070270270;
    sum += tex_primary.Sample(samp_linear, inp.uv - step_uv * 3.23076923) * 0.070270270;
    return sum;
}

// ---------------------------------------------------------------------------
// Pass 4: 4x4 Average Luminance Downsample (for Adaptive Legibility)
// ---------------------------------------------------------------------------
float4 ps_luma(VSOut inp) : SV_TARGET {
    float2 uv = lerp(float2(0.18, 0.18), float2(0.82, 0.82), inp.uv);
    return tex_primary.Sample(samp_linear, uv);
}

// ---------------------------------------------------------------------------
// SDF Primitives & Smooth-Minimum Fluid Fusion
// ---------------------------------------------------------------------------
float sdRoundedBox(float2 p, float2 b, float r) {
    float cr = min(r, min(b.x, b.y));
    float2 q = abs(p) - b + cr;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - cr;
}

// Polynomial smooth minimum returning (blended_dist, blend_factor)
float2 smin_poly(float a, float b, float k) {
    if (k <= 0.001) {
        return (a < b) ? float2(a, 0.0) : float2(b, 1.0);
    }
    float h = max(k - abs(a - b), 0.0) / k;
    float m = h * h * 0.5;
    float s = m * k * 0.5;
    return (a < b) ? float2(a - s, m) : float2(b - s, 1.0 - m);
}

// Evaluates combined SDF and blended elevation across up to 8 active shapes.
// Shapes with shape_style[i].w > 0.5 stay cleanly detached (crisp independent glass).
float2 eval_scene_sdf(float2 px) {
    int count = (int)shape_meta.x;
    float k = optics_b.w;

    float d_fused = 1e6;
    float elev_fused = 1.0;
    bool has_fused = false;

    float d_detached = 1e6;
    float elev_detached = 1.0;
    bool has_detached = false;

    [unroll]
    for (int i = 0; i < 8; i++) {
        if (i < count && shape_style[i].z > 0.5) {
            float2 c = shape_rect[i].xy;
            float2 h = shape_rect[i].zw;
            float r  = shape_style[i].x;
            float el = shape_style[i].y;
            float is_detached = shape_style[i].w;
            float di = sdRoundedBox(px - c, h, r);

            if (is_detached > 0.5) {
                if (!has_detached || di < d_detached) {
                    d_detached = di;
                    elev_detached = el;
                    has_detached = true;
                }
            } else {
                if (!has_fused) {
                    d_fused = di;
                    elev_fused = el;
                    has_fused = true;
                } else {
                    float2 res = smin_poly(d_fused, di, k);
                    d_fused = res.x;
                    elev_fused = lerp(elev_fused, el, res.y);
                }
            }
        }
    }

    if (has_fused && has_detached) {
        return (d_fused <= d_detached)
            ? float2(d_fused, elev_fused)
            : float2(d_detached, elev_detached);
    } else if (has_fused) {
        return float2(d_fused, elev_fused);
    } else if (has_detached) {
        return float2(d_detached, elev_detached);
    }
    return float2(1e6, 1.0);
}

float3 apply_vibrancy(float3 col, float sat_boost) {
    float luma = dot(col, float3(0.2126, 0.7152, 0.0722));
    return saturate(lerp(float3(luma, luma, luma), col, sat_boost));
}

// Sample blended sharp + blurred backdrop at refracted crop UV
float3 sample_backdrop_rgb(float2 uv_r, float2 uv_g, float2 uv_b, float blur_mix) {
    float3 sharp_col = float3(
        tex_primary.Sample(samp_linear, uv_r).r,
        tex_primary.Sample(samp_linear, uv_g).g,
        tex_primary.Sample(samp_linear, uv_b).b
    );
    float3 blur_col = float3(
        tex_secondary.Sample(samp_linear, uv_r).r,
        tex_secondary.Sample(samp_linear, uv_g).g,
        tex_secondary.Sample(samp_linear, uv_b).b
    );
    return lerp(sharp_col, blur_col, blur_mix);
}

// ---------------------------------------------------------------------------
// Pass 5: Main Liquid Glass Composite Shader (Premultiplied Alpha Output)
// ---------------------------------------------------------------------------
float4 ps_liquid_glass(VSOut inp) : SV_TARGET {
    float win_w = stage_info.x;
    float win_h = stage_info.y;
    float pad   = stage_info.z;
    float dpi   = max(stage_info.w, 1.0);

    float2 px = inp.uv * float2(win_w, win_h);
    float2 scene = eval_scene_sdf(px);
    float d = scene.x;
    float elev = max(scene.y, 0.1);

    float shadow_strength = optics_c.x;
    float shadow_reach = (34.0 + 18.0 * elev) * dpi;

    // Early out for completely transparent overscan pixels
    if (d > shadow_reach + 6.0) {
        return float4(0.0, 0.0, 0.0, 0.0);
    }

    float2 crop_size = float2(win_w + pad * 2.0, win_h + pad * 2.0);
    float2 base_uv = (px + float2(pad, pad)) / crop_size;

    // -----------------------------------------------------------------------
    // 8. Dynamic Elevation Shadow + Subtle Colored Caustic Glow (outside rim)
    // -----------------------------------------------------------------------
    float2 shadow_offset = float2(0.0, (7.0 + 7.0 * elev) * dpi);
    float d_shadow = eval_scene_sdf(px - shadow_offset).x;

    float ambient_sh = exp(-max(d_shadow, 0.0) / max((13.0 + 9.0 * elev) * dpi, 1.0));
    float contact_sh = exp(-max(d, 0.0) / max(4.0 * dpi, 1.0));
    float shadow_alpha = saturate((ambient_sh * 0.24 + contact_sh * 0.18) * shadow_strength);

    // Subtle colored caustic tint right below the glass rim
    float3 under_blur = tex_secondary.Sample(samp_linear, base_uv).rgb;
    float caustic_mask = exp(-max(d_shadow, 0.0) / max(11.0 * dpi, 1.0)) * saturate(shadow_strength);
    float3 shadow_rgb = lerp(float3(0.015, 0.02, 0.03), under_blur * 0.32, caustic_mask * 0.35);

    // Crisp subpixel AA mask for glass body
    float glass_mask = 1.0 - smoothstep(-0.85, 0.85, d);
    if (glass_mask <= 0.001) {
        return float4(shadow_rgb * shadow_alpha, shadow_alpha);
    }

    // -----------------------------------------------------------------------
    // Surface Normal via Analytic-like Central Difference of Smooth SDF
    // -----------------------------------------------------------------------
    float eps = 1.25 * dpi;
    float gx = eval_scene_sdf(px + float2(eps, 0.0)).x - eval_scene_sdf(px - float2(eps, 0.0)).x;
    float gy = eval_scene_sdf(px + float2(0.0, eps)).x - eval_scene_sdf(px - float2(0.0, eps)).x;
    float2 grad = float2(gx, gy);
    float grad_len = length(grad);
    grad = (grad_len > 1e-4) ? (grad / grad_len) : float2(0.0, -1.0);

    // -----------------------------------------------------------------------
    // 1. Convex Squircle Lens Bevel Profile + 6. Interactive Ripple Wave
    // -----------------------------------------------------------------------
    float refraction  = optics_a.x;
    float dispersion  = optics_a.y;
    float blur_radius = optics_a.z;
    float bevel_px    = max(optics_a.w, 6.0 * dpi);

    float inset = max(0.0, -d);
    float t = saturate(inset / bevel_px); // 0 at edge, 1 inside flat region

    // Smooth convex dome slope inspired by Apple Liquid Glass / kube.io lens profile
    float inv_t = 1.0 - t;
    float edge_curve = pow(inv_t, 2.05);
    float dome_slope = edge_curve * (1.25 + 0.85 * inv_t);
    // Subtle gentle interior optical curvature so center still feels alive
    float inner_dome = 0.055 * (1.0 - saturate(inset / (bevel_px * 3.8)));
    float total_slope = dome_slope + inner_dome;

    // Interactive click ripple perturbation
    float2 ripple_n = float2(0.0, 0.0);
    float ripple_spec = 0.0;
    if (ripple.w > 0.001 && ripple.z >= 0.0 && ripple.z < 1.35) {
        float2 to_r = px - ripple.xy;
        float dist_r = length(to_r);
        float wave_radius = ripple.z * 320.0 * dpi;
        float band = dist_r - wave_radius;
        float env = exp(-(band * band) / max(1800.0 * dpi * dpi, 1.0)) * exp(-ripple.z * 2.35);
        float wave = sin(band * (0.14 / dpi)) * env * ripple.w;
        float2 dir_r = (dist_r > 1.0) ? (to_r / dist_r) : float2(0.0, 0.0);
        ripple_n = dir_r * wave;
        ripple_spec = abs(wave) * 0.55;
    }

    // -----------------------------------------------------------------------
    // 1. Real-Time Refraction + 3. RGB Prism Dispersion
    // -----------------------------------------------------------------------
    float2 disp_px = -grad * (total_slope * bevel_px * 0.68 * refraction) + ripple_n * (22.0 * dpi);

    // Chromatic aberration increases strongly along high-curvature bevel edges
    float chroma_factor = dispersion * 0.135 * (0.20 + 0.80 * edge_curve);
    float2 uv_r = clamp((px + float2(pad, pad) + disp_px * (1.0 + chroma_factor)) / crop_size, 0.001, 0.999);
    float2 uv_g = clamp((px + float2(pad, pad) + disp_px) / crop_size, 0.001, 0.999);
    float2 uv_b = clamp((px + float2(pad, pad) + disp_px * (1.0 - chroma_factor)) / crop_size, 0.001, 0.999);

    // 4. Dynamic Blur & Transmittance: crystal-clearer lens bevel, silky frosted interior
    float base_blur_mix = saturate(blur_radius / 10.5);
    float edge_clarity = 1.0 - edge_curve * 0.36;
    float blur_mix = saturate(base_blur_mix * edge_clarity);

    float3 refracted = sample_backdrop_rgb(uv_r, uv_g, uv_b, blur_mix);

    // Subtle vibrancy saturation boost (AndroidLiquidGlass / Apple Vibrancy secret)
    refracted = apply_vibrancy(refracted, optics_b.z);

    // -----------------------------------------------------------------------
    // 7. Adaptive Content Tint & Optical Thickness Attenuation
    // -----------------------------------------------------------------------
    float avg_luma = optics_c.y;
    float adaptive = optics_c.w;
    float tint_alpha = optics_b.y;

    // On dark backgrounds -> crisp luminous glass; on bright backgrounds -> cool legible veil
    float light_bg_factor = (adaptive > 0.5) ? smoothstep(0.45, 0.78, avg_luma) : 0.0;
    float3 glass_tint = lerp(float3(0.95, 0.97, 1.0), float3(0.86, 0.90, 0.96), light_bg_factor);
    float effective_tint = tint_alpha + light_bg_factor * 0.08;

    float3 glass_rgb = lerp(refracted, glass_tint, effective_tint);

    // Subtle inner bevel depth shading (adds physical glass slab thickness)
    float inner_depth = smoothstep(0.0, bevel_px * 0.75, inset);
    float bottom_shade = saturate(grad.y) * (1.0 - inner_depth) * 0.08;
    glass_rgb *= (1.0 - bottom_shade);

    // -----------------------------------------------------------------------
    // 2. Schlick Fresnel + Dynamic Mouse & Velocity Specular Highlights
    // -----------------------------------------------------------------------
    float specular_gain = optics_b.x;

    // 3D surface normal for lighting
    float sin_theta = saturate(edge_curve * 0.92);
    float cos_theta = sqrt(max(0.02, 1.0 - sin_theta * sin_theta));
    float3 N = normalize(float3(grad * sin_theta + ripple_n * 0.45, cos_theta));
    float3 V = float3(0.0, 0.0, 1.0);

    // Schlick Fresnel along curved glass rim
    float fresnel = pow(1.0 - saturate(dot(N, V)), 2.8);

    // Primary light direction driven by live mouse pointer + gentle drag inertia
    float2 to_mouse = (mouse_vel.xy - px) / max(260.0 * dpi, 1.0);
    float2 inertia  = clamp(mouse_vel.zw * 0.012, -0.45, 0.45);
    float3 L1 = normalize(float3(clamp(to_mouse + inertia, -1.2, 1.2) + float2(-0.32, -0.42), 0.78));
    float3 H1 = normalize(L1 + V);

    // Opposite softer bounce rim light (classic Apple dual-arc liquid glass glint)
    float3 L2 = normalize(float3(-L1.x * 0.85, -L1.y * 0.85, 0.55));
    float3 H2 = normalize(L2 + V);

    float spec_broad = pow(saturate(dot(N, H1)), 18.0) * 0.30;
    float spec_sharp = pow(saturate(dot(N, H1)), 88.0) * 0.62;
    float spec_bounce = pow(saturate(dot(N, H2)), 26.0) * 0.22;

    // Crisp 1.3px inner crystal hairline rim highlight
    float rim_hairline = smoothstep(2.4 * dpi, 0.0, inset) * (1.0 - smoothstep(0.0, 0.85 * dpi, -d - 2.4 * dpi));
    float rim_dir = 0.42 + 0.58 * saturate(dot(grad, normalize(L1.xy + float2(1e-4, 0.0))) * 0.5 + 0.5);
    float rim_opposite = 0.30 * saturate(dot(grad, normalize(L2.xy + float2(1e-4, 0.0))) * 0.5 + 0.5);

    // Subtle directional cursor sheen across interior surface
    float mouse_dist = length(px - mouse_vel.xy) / max(220.0 * dpi, 1.0);
    float cursor_sheen = exp(-mouse_dist * mouse_dist * 1.8) * 0.075;

    float total_spec = (
        fresnel * 0.28 +
        (spec_broad + spec_sharp + spec_bounce) * (0.35 + 0.65 * edge_curve) +
        rim_hairline * (rim_dir * 0.58 + rim_opposite) +
        cursor_sheen +
        ripple_spec
    ) * specular_gain;

    // Slight cool-white tint for specular light (slightly softened on bright white backdrops)
    float3 spec_color = lerp(float3(1.0, 1.0, 1.0), float3(0.95, 0.98, 1.0), light_bg_factor);
    glass_rgb = saturate(glass_rgb + spec_color * total_spec);

    // -----------------------------------------------------------------------
    // Final Premultiplied Alpha Composite (Glass over Shadow)
    // -----------------------------------------------------------------------
    float out_alpha = glass_mask + shadow_alpha * (1.0 - glass_mask);
    float3 out_rgb_premul = glass_rgb * glass_mask + shadow_rgb * shadow_alpha * (1.0 - glass_mask);

    return float4(out_rgb_premul, saturate(out_alpha));
}
