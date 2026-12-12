<div align="center">

<img src="./public/icon.png" alt="Liquid Glass Widget Icon" width="88" height="88" />

# Liquid Glass Widget

**把苹果级物理「液态玻璃」搬上 Windows 桌面的模块化小组件宿主**

A Windows modular desktop widget host powered by native **DXGI + Direct3D 11 + DirectComposition** zero-copy optical refraction, featuring a 3-state **Windows SMTC Music Player** and live **AI Agent Quota Monitor (Antigravity & Codex)**.

[![Release](https://img.shields.io/github/v/release/xiruizhang675-cloud/liquid-glass-widget?include_prereleases&style=flat-square&color=3b82f6)](https://github.com/xiruizhang675-cloud/liquid-glass-widget/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=flat-square)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2011%20%2F%2010-0ea5e9?style=flat-square)](#系统要求)
[![Stack](https://img.shields.io/badge/Tauri%20v2-Rust%20%2B%20D3D11%20%2B%20React-8b5cf6?style=flat-square)](#本地开发与构建)

<br />

<img src="./docs/screenshots/hero-settings.jpg" alt="Liquid Glass Widget — 主界面与液态玻璃设置中心" width="740" />

<br />

*实时物理折射 Windows 11 壁纸纹理与 RGB 棱镜色散 · 独立悬停设置小球 · 4 套官方材质预设与双引擎热切换*

</div>

---

> ⚠️ **预发布说明（Pre-release）**：当前版本为公开预览版（`v0.2.0-alpha.1`），安装包仅约 **2.3 MB**。已内置 **Windows SMTC 音乐播放器** 与 **AI Agent 实时额度监控（Antigravity + Codex）** 独立双玻璃卡片，尚未覆盖全机型与极端多屏环境的完整压力测试，欢迎前往 [Releases](https://github.com/xiruizhang675-cloud/liquid-glass-widget/releases) 下载体验并提交 Issue / PR！

---

## 界面预览（三态平滑形变）

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/screenshots/mode-normal.jpg" alt="标准卡片态" width="100%" />
      <br />
      <b>标准卡片态（Normal Card）</b>
      <br />
      <sub>高清专辑封面取色光晕 · 律动频谱 · 可拖拽进度条 · 音源徽章</sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/screenshots/mode-expanded.jpg" alt="多音源展开态" width="100%" />
      <br />
      <b>多音源展开态（Expanded View）</b>
      <br />
      <sub>系统全部活跃媒体会话实时列表 · 一键切换控制不同播放器</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <br />
      <img src="./docs/screenshots/mode-compact.png" alt="微缩胶囊态" width="420" />
      <br />
      <b>微缩胶囊态（Compact Pill）</b>
      <br />
      <sub>旋转圆形专辑封面 + 歌名 + 快捷播控，极致轻量不挡屏</sub>
    </td>
  </tr>
</table>

---

## 核心特性

### 1. 双渲染引擎一键热切换（画质与功耗自己选）
- **`Liquid` 真折射模式（独显 / 现代核显推荐）**
  - **零拷贝实时取景**：Rust 原生调用 **DXGI Desktop Duplication** 按当前显示器 `HMONITOR` 精准捕获（自动避开虚拟显示适配器），全程 VRAM 显存直通，响应延迟低至 ~6ms。
  - **9 项物理光学特性 HLSL SDF 着色器**：实时背景凸透镜折射、菲涅尔边缘高光（随鼠标与拖拽惯性流转）、RGB 棱镜色散、Dual-Kawase 动态模糊、多形状 SDF 管线、弹性形变与点击液体波纹、GPU 亮度采样自适应深/浅文字、动态空间阴影与焦散光晕、连续材质过渡。
  - **四大官方材质预设**：`Apple 经典` · `清透水晶` · `丝绒磨砂` · `极客棱镜`，并支持展开 **8 项高级光学滑块** 实时微调。
- **`Eco` 低负载模式（轻薄本 / 离电省电）**
  - 一键关闭 DXGI 捕获与 D3D11 伴生玻璃窗，切换至 Windows 原生 **DWM Acrylic** 硬件模糊 + CSS 镜面高光，极低资源占用。

### 2. 1 号标准插件：Windows SMTC 音乐播放器
- **全播放器零侵入联动**：基于 Windows 原生 `GlobalSystemMediaTransportControls`（SMTC），自动接管 **QQ 音乐、网易云音乐、Spotify、Apple Music、酷狗、Chrome / Edge / B站、PotPlayer** 等播放信息、高清专辑封面（内置 SMTC 分块流读取 + 在线封面自动兜底）、封面主色动态光晕、可拖拽进度条与切歌控制。
- **三态弹簧形变**：`微缩胶囊` ↔ `标准卡片` ↔ `多音源展开态` 120Hz 锁步弹簧过渡。

### 3. 2 号标准插件：AI Agent 实时额度与状态监控（Antigravity + Codex）
- **零 Token 消耗、静默无黑框**：后台静默调用官方 `agy usage --json` 与 `codex app-server` JSON-RPC 接口，默认每 90 秒自动刷新并支持一键手动刷新。
- **精细分组与颜色预警**：实时显示 **Antigravity**（Gemini 5h / 周、Claude & GPT 5h / 周）与 **Codex**（5h / 7d 周窗口、Plus 方案、免费重置卡数量）剩余百分比与精确重置倒计时，进度条随余量自动切换青绿 / 琥珀 / 玫红预警。
- **本地状态 Webhook 总线（`127.0.0.1:47821`）**：支持接收 Codex / Antigravity / 任意外部 Agent 的 Hook 状态推送（运行中 / **等你审批脉冲提醒** / 已完成），展开卡片即可一键复制 Hook 配置片段。

### 4. 独立双玻璃卡片与克制交互
- **独立多卡排布**：音乐卡片与 AI 额度卡片以完全独立的液态玻璃体呈现（零粘连），支持设置内一键切换 **纵向堆叠 ↔ 横向并排**、单独开关每个模块、以及两张卡片各自独立折叠成胶囊。
- **右侧悬停独立设置球**：平时桌面只留纯粹的玻璃卡片；鼠标移至右侧边缘阈值区时，完全独立的圆形设置玻璃球弹性弹出（自带安全走廊与离场缓冲防误触，胶囊态下与本体 1:1 等高对齐）。
- **截屏友好模式**：`Liquid` 模式默认启用 `WDA_EXCLUDEFROMCAPTURE` 防止自捕获死循环；设置栏与托盘内置「截屏模式」，一键冻结当前折射背景即可用系统/微信截图或录屏分享。
- **自动配置记忆**：引擎模式、预设、光学参数、窗口位置、置顶状态、模块开关与视图形态自动持久化至 `%APPDATA%\com.liquidglass.widget\config.json`。

---

## 扩展路线图（Roadmap）

项目从第一天起采用 `Core Shell` + `Data Provider` + `WidgetRegistry` 三层解耦架构，未来新插件零重构无缝接入：

- [x] **Phase 0**：双引擎液态玻璃外壳（DXGI + D3D11 + DirectComposition + 9 特性 HLSL Shader + Eco 降级）
- [x] **Phase 1**：可扩展插件宿主框架 + 1 号核心插件「Windows SMTC 音乐播放器」+ 官方材质设置中心
- [x] **Phase 2**：**AI Agent Hub 插件**（Antigravity + Codex 官方零 Token 实时额度与重置倒计时 + 本地 Webhook 实时工作状态总线 + 独立双玻璃卡片）
- [ ] **Phase 3**：**To-Do 轻待办**、**电池电量 & 硬件状态**、插电/离电自动切引擎、全屏游戏自动休眠

---

## 快速安装

前往 [GitHub Releases](https://github.com/xiruizhang675-cloud/liquid-glass-widget/releases) 下载最新版本：
- **安装版（推荐）**：`LiquidGlassWidget_x.x.x_x64-setup.exe`（仅 ~2.3 MB）
- **便携免安装版**：`LiquidGlassWidget_x.x.x_x64-portable.exe`（下载即用）

### 系统要求
- **操作系统**：Windows 11（推荐）或 Windows 10 2004+（64 位）
- **运行时**：Microsoft Edge WebView2 Runtime（Windows 11 已自带）
- **显卡**：`Liquid` 模式支持独立显卡及现代集成显卡（Direct3D 11）；无独显或追求极致省电可随时切至 `Eco` 模式

---

## 本地开发与构建

### 前置环境
- [Node.js](https://nodejs.org/) >= 20 & [pnpm](https://pnpm.io/) >= 10
- [Rust](https://rustup.rs/)（`x86_64-pc-windows-msvc`）
- Visual Studio C++ Build Tools + Windows 10/11 SDK

### 运行与打包
```bash
# 安装前端依赖
pnpm install

# 启动开发环境（Vite + Tauri 热重载）
pnpm tauri dev

# 构建 Release 版本与 Windows 安装包
pnpm tauri build
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
