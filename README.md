# Liquid Glass Widget

> **Pre-release / Preview (`v0.1.0-alpha.1`)**: A Windows modular desktop widget host featuring a native **DXGI + Direct3D 11 + DirectComposition** zero-copy **Liquid Glass** optical engine, starting with a 3-state **Windows SMTC Music Player** plugin.

一款面向 Windows 11/10 的 **Liquid Glass（液态玻璃）** 模块化桌面小组件宿主。底层采用 **Tauri v2 + Rust 原生 DXGI Desktop Duplication + Direct3D 11 + DirectComposition** 零拷贝渲染管线，实现接近 iOS 液态玻璃的真实物理折射与棱镜色散，并以高度可扩展的插件架构，从 **Windows SMTC 音乐播放器** 起步，逐步拓展至 AI Agent 状态与额度监控（Codex / Antigravity）、轻待办与系统硬件状态。

> ⚠️ **预发布说明**：当前处于早期预览版（Pre-release），尚未完成全机型、多分辨率与极端场景的全面压力测试，欢迎体验并提交 Issue / PR 反馈！

---

## 核心特性

### 1. 双渲染引擎一键热切换（把画质与性能选择权交给用户）
- **`Liquid` 真折射模式（独显 / 现代核显推荐）**
  - **零拷贝实时取景**：Rust 原生调用 **DXGI Desktop Duplication** 按当前显示器 `HMONITOR` 精准捕获（自动避开虚拟显示适配器），全程 VRAM 显存直通，延迟低至 ~6ms。
  - **9 项物理光学特性 HLSL SDF 着色器**：实时背景凸透镜折射、菲涅尔边缘高光（随鼠标与拖拽惯性流转）、RGB 棱镜色散、Dual-Kawase 动态模糊、多胶囊平滑融合（Metaball SDF）、弹性形变与点击液体波纹、GPU 亮度采样自适应深/浅文字、动态空间阴影与焦散光晕、连续材质过渡。
  - **四大官方预设**：`Apple 经典` · `清透水晶` · `丝绒磨砂` · `极客棱镜`，并支持展开 **8 项高级光学参数滑块** 实时微调。
- **`Eco` 低负载模式（轻薄本 / 离电省电）**
  - 一键关闭 DXGI 捕获与 D3D11 伴生玻璃窗，切换至 Windows 原生 **DWM Acrylic** 硬件模糊 + CSS 镜面高光，极低占用。

### 2. 1 号标准插件：Windows SMTC 音乐播放器
- **全播放器零侵入联动**：基于 Windows 原生 `GlobalSystemMediaTransportControls`（SMTC），自动接管 **QQ 音乐、网易云音乐、Spotify、Apple Music、酷狗、Chrome / Edge / B站、PotPlayer** 等播放状态、高清专辑封面（内置 SMTC 分块流读取 + 在线封面兜底）、封面主色动态光晕、可拖拽进度条与切歌控制。
- **三态弹簧形变**：
  - **微缩胶囊态**（旋转封面 + 歌名 + 快捷播放/切歌）；
  - **标准卡片态**（完整封面 + 音源徽章 + 律动频谱 + 进度条 + 播放控制）；
  - **展开态**（多播放源实时列表，一键切换当前控制的播放器）。

### 3. 克制的桌面交互与持久化
- **右侧悬停独立设置球**：平时桌面只留纯粹的音乐卡片；鼠标移至右侧边缘阈值区时，完全独立的圆形设置玻璃球弹性弹出（配备防误触安全走廊与消隐缓冲，胶囊态下与本体 1:1 等高对齐）。
- **截屏友好模式**：`Liquid` 模式为避免自捕获死循环默认开启 `WDA_EXCLUDEFROMCAPTURE`，设置栏与系统托盘内置「截屏模式」，一键冻结折射背景即可使用系统/微信截屏。
- **自动配置记忆**：引擎模式、预设、光学参数、窗口位置、置顶状态与视图形态自动持久化至 `%APPDATA%\com.liquidglass.widget\config.json`。

---

## 扩展路线图（Roadmap）

项目从第一天起采用 `Core Shell` + `Data Provider` + `WidgetRegistry` 三层解耦架构：

- [x] **Phase 0**：双引擎液态玻璃外壳（DXGI + D3D11 + DirectComposition + 9 特性 HLSL Shader + Eco 降级）
- [x] **Phase 1**：可扩展插件宿主框架 + 1 号核心插件「Windows SMTC 音乐播放器」+ 官方材质设置中心
- [ ] **Phase 2**：**AI Agent Hub 插件**（本地 HTTP/WebSocket Bridge，实时监控 Codex / Antigravity 运行状态、等待审批提醒与剩余额度）
- [ ] **Phase 3**：**To-Do 轻待办**、**电池电量 & 硬件状态**、插电/离电自动切引擎、全屏游戏自动休眠

---

## 系统要求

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
