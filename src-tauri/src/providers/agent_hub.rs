use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
pub const WEBHOOK_PORT: u16 = 47821;
const POLL_INTERVAL_SECS: u64 = 90;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentRunState {
    Idle,
    Running,
    WaitingApproval,
    Done,
    Error,
}

impl Default for AgentRunState {
    fn default() -> Self {
        Self::Idle
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaBucket {
    pub id: String,
    pub group: String,
    pub label: String,
    /// "5h" | "weekly" | custom window label
    pub window: String,
    /// Remaining percentage in 0.0 ..= 100.0
    pub remaining_percent: f32,
    /// Exact UTC Unix timestamp (seconds) when quota refreshes, if applicable
    pub resets_at_unix: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub id: String,
    pub name: String,
    pub installed: bool,
    pub plan_label: Option<String>,
    pub reset_credits: Option<u32>,
    pub run_state: AgentRunState,
    pub task_summary: Option<String>,
    pub state_updated_unix: u64,
    pub quota_updated_unix: Option<u64>,
    pub buckets: Vec<QuotaBucket>,
    pub error: Option<String>,
}

impl AgentStatus {
    fn new_empty(id: &str, name: &str) -> Self {
        Self {
            id: id.to_string(),
            name: name.to_string(),
            installed: false,
            plan_label: None,
            reset_credits: None,
            run_state: AgentRunState::Idle,
            task_summary: None,
            state_updated_unix: now_unix_secs(),
            quota_updated_unix: None,
            buckets: Vec::new(),
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsSnapshot {
    pub antigravity: AgentStatus,
    pub codex: AgentStatus,
    pub webhook_port: u16,
    pub webhook_listening: bool,
    pub refreshing: bool,
    pub updated_at_unix: u64,
}

impl Default for AgentsSnapshot {
    fn default() -> Self {
        Self {
            antigravity: AgentStatus::new_empty("antigravity", "Antigravity"),
            codex: AgentStatus::new_empty("codex", "Codex"),
            webhook_port: WEBHOOK_PORT,
            webhook_listening: false,
            refreshing: false,
            updated_at_unix: now_unix_secs(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WebhookEventPayload {
    provider: String,
    state: Option<String>,
    task_summary: Option<String>,
    quotas: Option<Vec<QuotaBucket>>,
}

enum HubCommand {
    RefreshNow,
    Shutdown,
}

pub struct AgentHubProvider {
    snapshot: Arc<Mutex<AgentsSnapshot>>,
    cmd_tx: Sender<HubCommand>,
    _poller_thread: Option<JoinHandle<()>>,
    _webhook_thread: Option<JoinHandle<()>>,
}

impl AgentHubProvider {
    pub fn start(app_handle: AppHandle) -> Self {
        let snapshot = Arc::new(Mutex::new(AgentsSnapshot::default()));
        let (cmd_tx, cmd_rx) = mpsc::channel::<HubCommand>();

        let snap_poll = Arc::clone(&snapshot);
        let app_poll = app_handle.clone();
        let poller = std::thread::Builder::new()
            .name("provider-agent-poller".into())
            .spawn(move || {
                run_poller_loop(app_poll, snap_poll, cmd_rx);
            })
            .ok();

        let snap_hook = Arc::clone(&snapshot);
        let app_hook = app_handle;
        let webhook = std::thread::Builder::new()
            .name("provider-agent-webhook".into())
            .spawn(move || {
                run_webhook_server(app_hook, snap_hook);
            })
            .ok();

        Self {
            snapshot,
            cmd_tx,
            _poller_thread: poller,
            _webhook_thread: webhook,
        }
    }

    pub fn get_snapshot(&self) -> AgentsSnapshot {
        self.snapshot.lock().clone()
    }

    pub fn refresh_now(&self) {
        let _ = self.cmd_tx.send(HubCommand::RefreshNow);
    }
}

impl Drop for AgentHubProvider {
    fn drop(&mut self) {
        let _ = self.cmd_tx.send(HubCommand::Shutdown);
    }
}

// ---------------------------------------------------------------------------
// Background Poller Loop (Runs agy & codex collectors in parallel)
// ---------------------------------------------------------------------------
fn run_poller_loop(
    app_handle: AppHandle,
    snapshot: Arc<Mutex<AgentsSnapshot>>,
    cmd_rx: mpsc::Receiver<HubCommand>,
) {
    // Immediate first fetch on startup
    perform_quota_refresh(&app_handle, &snapshot);

    loop {
        match cmd_rx.recv_timeout(Duration::from_secs(POLL_INTERVAL_SECS)) {
            Ok(HubCommand::Shutdown) => break,
            Ok(HubCommand::RefreshNow) => {
                // Drain extra duplicate refresh clicks
                while let Ok(extra) = cmd_rx.try_recv() {
                    if matches!(extra, HubCommand::Shutdown) {
                        return;
                    }
                }
                perform_quota_refresh(&app_handle, &snapshot);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                expire_stale_run_states(&snapshot);
                perform_quota_refresh(&app_handle, &snapshot);
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}

fn perform_quota_refresh(app_handle: &AppHandle, snapshot: &Arc<Mutex<AgentsSnapshot>>) {
    {
        let mut s = snapshot.lock();
        s.refreshing = true;
    }
    emit_snapshot(app_handle, snapshot);

    // Fetch Antigravity & Codex quotas concurrently so total latency is max(agy, codex) ~2-4s
    let agy_handle = std::thread::spawn(fetch_antigravity_quota);
    let codex_handle = std::thread::spawn(fetch_codex_quota);

    let agy_res = agy_handle.join().unwrap_or_else(|_| Err("collector panicked".to_string()));
    let codex_res = codex_handle.join().unwrap_or_else(|_| Err("collector panicked".to_string()));

    let now = now_unix_secs();
    {
        let mut s = snapshot.lock();
        s.refreshing = false;
        s.updated_at_unix = now;

        match agy_res {
            Ok(data) => {
                s.antigravity.installed = true;
                s.antigravity.buckets = data.buckets;
                s.antigravity.plan_label = data.plan_label;
                s.antigravity.quota_updated_unix = Some(now);
                s.antigravity.error = None;
            }
            Err(err) => {
                s.antigravity.installed = find_agy_binary().is_some();
                s.antigravity.error = Some(err);
            }
        }

        match codex_res {
            Ok(data) => {
                s.codex.installed = true;
                s.codex.buckets = data.buckets;
                s.codex.plan_label = data.plan_label;
                s.codex.reset_credits = data.reset_credits;
                s.codex.quota_updated_unix = Some(now);
                s.codex.error = None;
            }
            Err(err) => {
                s.codex.installed = find_codex_binary().is_some();
                s.codex.error = Some(err);
            }
        }
    }

    emit_snapshot(app_handle, snapshot);
}

fn expire_stale_run_states(snapshot: &Arc<Mutex<AgentsSnapshot>>) {
    let now = now_unix_secs();
    let mut guard = snapshot.lock();
    let s = &mut *guard;
    for agent in [&mut s.antigravity, &mut s.codex] {
        let age = now.saturating_sub(agent.state_updated_unix);
        match agent.run_state {
            AgentRunState::Done if age > 45 => {
                agent.run_state = AgentRunState::Idle;
                agent.task_summary = None;
            }
            AgentRunState::Running if age > 600 => {
                agent.run_state = AgentRunState::Idle;
            }
            _ => {}
        }
    }
}

fn emit_snapshot(app_handle: &AppHandle, snapshot: &Arc<Mutex<AgentsSnapshot>>) {
    let cloned = snapshot.lock().clone();
    let _ = app_handle.emit("provider://agents", &cloned);
}

struct QuotaFetchResult {
    plan_label: Option<String>,
    reset_credits: Option<u32>,
    buckets: Vec<QuotaBucket>,
}

// ---------------------------------------------------------------------------
// Collector 1: Google Antigravity (`agy usage --json`, 0 tokens)
// ---------------------------------------------------------------------------
fn find_agy_binary() -> Option<PathBuf> {
    if let Some(p) = find_in_path("agy.exe") {
        return Some(p);
    }
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let candidate = PathBuf::from(local_app_data).join("agy").join("bin").join("agy.exe");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn fetch_antigravity_quota() -> Result<QuotaFetchResult, String> {
    let bin = find_agy_binary().ok_or_else(|| "未检测到 agy CLI".to_string())?;

    let mut child = Command::new(&bin)
        .args(["usage", "--json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("启动 agy 失败: {e}"))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取 agy 输出".to_string())?;

    let reader_handle = std::thread::spawn(move || {
        let mut buf = String::new();
        let mut r = BufReader::new(stdout);
        let _ = r.read_to_string(&mut buf);
        buf
    });

    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("agy usage 响应超时".to_string());
                }
                std::thread::sleep(Duration::from_millis(60));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("等待 agy 失败: {e}"));
            }
        }
    }

    let raw = reader_handle.join().unwrap_or_default();
    let json_line = raw
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .ok_or_else(|| "agy 未返回有效 JSON".to_string())?;

    let root: Value =
        serde_json::from_str(json_line).map_err(|e| format!("解析 agy JSON 失败: {e}"))?;

    let groups = root
        .pointer("/command/data/groups")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "agy 返回中未找到额度分组".to_string())?;

    let mut buckets = Vec::new();
    for g in groups {
        let raw_group = g.get("name").and_then(|v| v.as_str()).unwrap_or("Models");
        let short_group = if raw_group.to_ascii_lowercase().contains("gemini") {
            "Gemini".to_string()
        } else if raw_group.to_ascii_lowercase().contains("claude") {
            "Claude/GPT".to_string()
        } else {
            raw_group.to_string()
        };

        if let Some(arr) = g.get("buckets").and_then(|v| v.as_array()) {
            for b in arr {
                let id = b
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("bucket")
                    .to_string();
                let window = b
                    .get("window")
                    .and_then(|v| v.as_str())
                    .unwrap_or("5h")
                    .to_string();
                let frac = b
                    .get("remaining_fraction")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(0.0);
                let pct = ((frac * 100.0).clamp(0.0, 100.0) * 10.0).round() as f32 / 10.0;
                let reset_ts = b
                    .get("reset_time")
                    .and_then(|v| v.as_str())
                    .and_then(parse_rfc3339_utc_to_unix);

                let label = match window.as_str() {
                    "5h" => format!("{short_group} 5h"),
                    "weekly" => format!("{short_group} 周"),
                    other => format!("{short_group} {other}"),
                };

                buckets.push(QuotaBucket {
                    id,
                    group: short_group.clone(),
                    label,
                    window,
                    remaining_percent: pct,
                    resets_at_unix: reset_ts,
                });
            }
        }
    }

    // Sort cleanly: Gemini 5h, Gemini weekly, Claude/GPT 5h, Claude/GPT weekly
    buckets.sort_by_key(|b| {
        let g_rank = if b.group == "Gemini" { 0 } else { 1 };
        let w_rank = if b.window == "5h" { 0 } else { 1 };
        (g_rank, w_rank)
    });

    Ok(QuotaFetchResult {
        plan_label: Some("Antigravity".to_string()),
        reset_credits: None,
        buckets,
    })
}

// ---------------------------------------------------------------------------
// Collector 2: OpenAI Codex (`codex app-server` JSON-RPC account/rateLimits/read)
// ---------------------------------------------------------------------------
fn find_codex_binary() -> Option<PathBuf> {
    if let Some(p) = find_in_path("codex.exe") {
        return Some(p);
    }
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let candidate = PathBuf::from(local_app_data)
            .join("Programs")
            .join("OpenAI")
            .join("Codex")
            .join("bin")
            .join("codex.exe");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let candidate = PathBuf::from(profile).join(".codex").join("bin").join("codex.exe");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn fetch_codex_quota() -> Result<QuotaFetchResult, String> {
    let bin = find_codex_binary().ok_or_else(|| "未检测到 Codex CLI".to_string())?;

    let mut child = Command::new(&bin)
        .arg("app-server")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("启动 codex app-server 失败: {e}"))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "无法打开 codex stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法打开 codex stdout".to_string())?;

    let (line_tx, line_rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            if line_tx.send(line).is_err() {
                break;
            }
        }
    });

    // Step 1: JSON-RPC initialize handshake
    let init_req = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"liquid-glass-widget\",\"version\":\"0.2.0\"}}}\n";
    stdin
        .write_all(init_req.as_bytes())
        .and_then(|_| stdin.flush())
        .map_err(|e| format!("写入 initialize 失败: {e}"))?;

    let deadline = Instant::now() + Duration::from_secs(12);
    let mut sent_rate_limits = false;
    let mut response_json: Option<Value> = None;

    while Instant::now() < deadline {
        let rem = deadline.saturating_duration_since(Instant::now());
        match line_rx.recv_timeout(rem.min(Duration::from_millis(400))) {
            Ok(line) => {
                let Ok(val) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                let id_num = val.get("id").and_then(|v| v.as_i64());
                if id_num == Some(1) && !sent_rate_limits {
                    let next_reqs = "{\"jsonrpc\":\"2.0\",\"method\":\"initialized\",\"params\":{}}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"account/rateLimits/read\",\"params\":{}}\n";
                    let _ = stdin.write_all(next_reqs.as_bytes()).and_then(|_| stdin.flush());
                    sent_rate_limits = true;
                } else if id_num == Some(2) {
                    response_json = Some(val);
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    // Always cleanly terminate helper app-server so zero idle memory stays resident
    drop(stdin);
    let _ = child.kill();
    let _ = child.wait();

    let resp = response_json.ok_or_else(|| "Codex 额度接口超时".to_string())?;
    let result = resp
        .get("result")
        .ok_or_else(|| "Codex 未返回有效 result（可能未登录）".to_string())?;

    let rl = result
        .get("rateLimits")
        .ok_or_else(|| "Codex 响应缺少 rateLimits".to_string())?;

    let plan_label = rl
        .get("planType")
        .and_then(|v| v.as_str())
        .map(capitalize_plan);

    let reset_credits = result
        .pointer("/rateLimitResetCredits/availableCount")
        .and_then(|v| v.as_u64())
        .map(|n| n as u32);

    let mut buckets = Vec::new();
    if let Some(p) = rl.get("primary").filter(|v| v.is_object()) {
        if let Some(b) = parse_codex_window("codex-5h", p) {
            buckets.push(b);
        }
    }
    if let Some(s) = rl.get("secondary").filter(|v| v.is_object()) {
        if let Some(b) = parse_codex_window("codex-weekly", s) {
            buckets.push(b);
        }
    }

    Ok(QuotaFetchResult {
        plan_label,
        reset_credits,
        buckets,
    })
}

fn parse_codex_window(id: &str, obj: &Value) -> Option<QuotaBucket> {
    let used = obj.get("usedPercent").and_then(|v| v.as_f64())?;
    let remaining = ((100.0 - used).clamp(0.0, 100.0) * 10.0).round() as f32 / 10.0;
    let mins = obj
        .get("windowDurationMins")
        .and_then(|v| v.as_u64())
        .unwrap_or(300);
    let (window, label) = if mins <= 360 {
        ("5h".to_string(), "Codex 5h".to_string())
    } else if mins >= 10_000 {
        ("weekly".to_string(), "Codex 周".to_string())
    } else {
        (format!("{}h", mins / 60), format!("Codex {}h", mins / 60))
    };
    let resets_at_unix = obj.get("resetsAt").and_then(|v| v.as_i64()).filter(|&ts| ts > 1_000_000);

    Some(QuotaBucket {
        id: id.to_string(),
        group: "Codex".to_string(),
        label,
        window,
        remaining_percent: remaining,
        resets_at_unix,
    })
}

// ---------------------------------------------------------------------------
// Lightweight Local HTTP/1.1 Webhook Server (127.0.0.1:47821, std::net only)
// Receives real-time Hook events from Codex, Antigravity, or any future agent
// ---------------------------------------------------------------------------
fn run_webhook_server(app_handle: AppHandle, snapshot: Arc<Mutex<AgentsSnapshot>>) {
    let Ok(listener) = TcpListener::bind(("127.0.0.1", WEBHOOK_PORT)) else {
        return;
    };

    {
        let mut s = snapshot.lock();
        s.webhook_listening = true;
    }
    emit_snapshot(&app_handle, &snapshot);

    for stream in listener.incoming().flatten() {
        handle_http_client(stream, &app_handle, &snapshot);
    }
}

fn handle_http_client(
    mut stream: TcpStream,
    app_handle: &AppHandle,
    snapshot: &Arc<Mutex<AgentsSnapshot>>,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));

    let mut buf = [0u8; 16384];
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };

    let req = String::from_utf8_lossy(&buf[..n]);
    let first_line = req.lines().next().unwrap_or("");

    if first_line.starts_with("GET /v1/health") {
        let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}";
        let _ = stream.write_all(resp.as_bytes());
        return;
    }

    if first_line.starts_with("POST /v1/agent/event") {
        let body = req
            .split_once("\r\n\r\n")
            .map(|(_, b)| b.trim())
            .unwrap_or("");
        if let Ok(evt) = serde_json::from_str::<WebhookEventPayload>(body) {
            apply_webhook_event(app_handle, snapshot, evt);
            let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}";
            let _ = stream.write_all(resp.as_bytes());
            return;
        }
        let resp = "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = stream.write_all(resp.as_bytes());
        return;
    }

    let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    let _ = stream.write_all(resp.as_bytes());
}

fn apply_webhook_event(
    app_handle: &AppHandle,
    snapshot: &Arc<Mutex<AgentsSnapshot>>,
    evt: WebhookEventPayload,
) {
    let provider = evt.provider.to_ascii_lowercase();
    let parsed_state = evt.state.as_deref().map(|st| match st.to_ascii_lowercase().as_str() {
        "running" | "thinking" | "working" | "tool_use" => AgentRunState::Running,
        "waiting" | "waiting_approval" | "permission" | "ask" => AgentRunState::WaitingApproval,
        "done" | "completed" | "finished" => AgentRunState::Done,
        "error" | "failed" => AgentRunState::Error,
        _ => AgentRunState::Idle,
    });

    let now = now_unix_secs();
    {
        let mut s = snapshot.lock();
        let target = if provider.contains("codex") {
            Some(&mut s.codex)
        } else if provider.contains("antigravity") || provider.contains("agy") {
            Some(&mut s.antigravity)
        } else {
            None
        };

        if let Some(agent) = target {
            if let Some(st) = parsed_state {
                agent.run_state = st;
                agent.state_updated_unix = now;
            }
            if let Some(summary) = evt.task_summary {
                agent.task_summary = if summary.trim().is_empty() {
                    None
                } else {
                    Some(summary)
                };
            }
            if let Some(custom_quotas) = evt.quotas {
                if !custom_quotas.is_empty() {
                    agent.buckets = custom_quotas;
                    agent.quota_updated_unix = Some(now);
                }
            }
        }
        s.updated_at_unix = now;
    }

    emit_snapshot(app_handle, snapshot);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
fn find_in_path(exe_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(exe_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn capitalize_plan(raw: &str) -> String {
    let mut chars = raw.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Parses RFC 3339 UTC strings like "2026-12-13T06:12:52Z" into Unix seconds without extra crates.
/// Returns `None` for Unix epoch placeholders (year <= 1970).
fn parse_rfc3339_utc_to_unix(s: &str) -> Option<i64> {
    let clean = s.trim().trim_end_matches('Z');
    let (date_part, time_part) = clean.split_once('T')?;
    let mut d_it = date_part.split('-');
    let year: i64 = d_it.next()?.parse().ok()?;
    let month: u32 = d_it.next()?.parse().ok()?;
    let day: u32 = d_it.next()?.parse().ok()?;
    if year <= 1970 {
        return None;
    }

    let time_no_frac = time_part.split('.').next().unwrap_or(time_part);
    let mut t_it = time_no_frac.split(':');
    let hour: i64 = t_it.next()?.parse().ok()?;
    let min: i64 = t_it.next()?.parse().ok()?;
    let sec: i64 = t_it.next().and_then(|v| v.parse().ok()).unwrap_or(0);

    let days = days_from_civil(year, month, day);
    Some(days * 86_400 + hour * 3_600 + min * 60 + sec)
}

/// Howard Hinnant's civil-to-days algorithm (days since 1970-01-01)
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let mp = if m > 2 { m - 3 } else { m + 9 } as u64;
    let doy = (153 * mp + 2) / 5 + (d as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + (doe as i64) - 719_468
}
