use base64::Engine;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Storage::Streams::DataReader;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PlaybackStatus {
    Playing,
    Paused,
    Stopped,
    Idle,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MediaSourceInfo {
    pub id: String,
    pub display_name: String,
    pub status: PlaybackStatus,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSnapshot {
    pub has_session: bool,
    pub source_id: String,
    pub source_name: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub cover_data_url: Option<String>,
    pub status: PlaybackStatus,
    pub position_ms: i64,
    pub duration_ms: i64,
    pub timestamp_ms: u64,
    pub can_play_pause: bool,
    pub can_next: bool,
    pub can_previous: bool,
    pub can_seek: bool,
    pub sources: Vec<MediaSourceInfo>,
}

impl Default for MediaSnapshot {
    fn default() -> Self {
        Self {
            has_session: false,
            source_id: String::new(),
            source_name: "等待播放".to_string(),
            title: "暂无媒体播放".to_string(),
            artist: "打开网易云 / Spotify / QQ音乐 / 浏览器即可自动联动".to_string(),
            album: String::new(),
            cover_data_url: None,
            status: PlaybackStatus::Idle,
            position_ms: 0,
            duration_ms: 0,
            timestamp_ms: now_unix_ms(),
            can_play_pause: false,
            can_next: false,
            can_previous: false,
            can_seek: false,
            sources: Vec::new(),
        }
    }
}

pub enum MediaCommand {
    TogglePlayPause,
    Next,
    Previous,
    Seek(i64), // milliseconds
    SelectSource(Option<String>),
    Refresh,
    Shutdown,
}

pub struct MediaSmtcProvider {
    snapshot: Arc<Mutex<MediaSnapshot>>,
    cmd_tx: Sender<MediaCommand>,
    _thread: Option<JoinHandle<()>>,
}

impl MediaSmtcProvider {
    pub fn start(app_handle: AppHandle) -> Self {
        let snapshot = Arc::new(Mutex::new(MediaSnapshot::default()));
        let (cmd_tx, cmd_rx) = mpsc::channel::<MediaCommand>();

        let snap_bg = Arc::clone(&snapshot);
        let handle = std::thread::Builder::new()
            .name("provider-media-smtc".into())
            .spawn(move || {
                run_smtc_loop(app_handle, snap_bg, cmd_rx);
            })
            .ok();

        Self {
            snapshot,
            cmd_tx,
            _thread: handle,
        }
    }

    pub fn get_snapshot(&self) -> MediaSnapshot {
        self.snapshot.lock().clone()
    }

    pub fn send_command(&self, cmd: MediaCommand) {
        let _ = self.cmd_tx.send(cmd);
    }
}

impl Drop for MediaSmtcProvider {
    fn drop(&mut self) {
        let _ = self.cmd_tx.send(MediaCommand::Shutdown);
    }
}

fn run_smtc_loop(
    app_handle: AppHandle,
    snapshot: Arc<Mutex<MediaSnapshot>>,
    cmd_rx: mpsc::Receiver<MediaCommand>,
) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    let mut manager: Option<GlobalSystemMediaTransportControlsSessionManager> = None;
    let mut preferred_source: Option<String> = None;
    let mut cover_cache: HashMap<String, Option<String>> = HashMap::new();
    let mut last_signature = String::new();

    loop {
        // Ensure SMTC manager is ready
        if manager.is_none() {
            if let Ok(op) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync() {
                if let Ok(mgr) = op.get() {
                    manager = Some(mgr);
                }
            }
        }

        // Wait up to 450ms for an immediate command, or wake to poll SMTC state
        let mut force_emit = false;
        match cmd_rx.recv_timeout(Duration::from_millis(450)) {
            Ok(MediaCommand::Shutdown) => break,
            Ok(cmd) => {
                if let Some(ref mgr) = manager {
                    handle_command(mgr, &mut preferred_source, cmd);
                    // Short delay so media player updates its SMTC properties before we re-read
                    std::thread::sleep(Duration::from_millis(85));
                }
                force_emit = true;
                // Drain any queued extra commands
                while let Ok(extra) = cmd_rx.try_recv() {
                    if matches!(extra, MediaCommand::Shutdown) {
                        unsafe {
                            CoUninitialize();
                        }
                        return;
                    }
                    if let Some(ref mgr) = manager {
                        handle_command(mgr, &mut preferred_source, extra);
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }

        let next_snap = match manager {
            Some(ref mgr) => read_snapshot(mgr, &preferred_source, &mut cover_cache),
            None => MediaSnapshot::default(),
        };

        // Keep cache bounded
        if cover_cache.len() > 24 {
            cover_cache.clear();
        }

        let sig = format!(
            "{}|{}|{}|{}|{:?}|{}|{}|{}|{}",
            next_snap.has_session,
            next_snap.source_id,
            next_snap.title,
            next_snap.artist,
            next_snap.status,
            next_snap.position_ms / 500, // smooth 0.5s sync bucket
            next_snap.duration_ms,
            next_snap.sources.len(),
            next_snap.cover_data_url.as_ref().map(|s| s.len()).unwrap_or(0)
        );

        if force_emit || sig != last_signature {
            last_signature = sig;
            *snapshot.lock() = next_snap.clone();
            let _ = app_handle.emit("provider://media", &next_snap);
        }
    }

    unsafe {
        CoUninitialize();
    }
}

fn pick_session(
    mgr: &GlobalSystemMediaTransportControlsSessionManager,
    preferred_source: &Option<String>,
) -> Option<GlobalSystemMediaTransportControlsSession> {
    if let Some(ref pref) = preferred_source {
        if let Ok(sessions) = mgr.GetSessions() {
            let len = sessions.Size().unwrap_or(0);
            for i in 0..len {
                if let Ok(s) = sessions.GetAt(i) {
                    if let Ok(id) = s.SourceAppUserModelId() {
                        if id.to_string_lossy() == *pref {
                            return Some(s);
                        }
                    }
                }
            }
        }
    }

    if let Ok(cur) = mgr.GetCurrentSession() {
        return Some(cur);
    }

    // Fallback: pick first session that is playing, or first available
    if let Ok(sessions) = mgr.GetSessions() {
        let len = sessions.Size().unwrap_or(0);
        let mut first: Option<GlobalSystemMediaTransportControlsSession> = None;
        for i in 0..len {
            if let Ok(s) = sessions.GetAt(i) {
                if first.is_none() {
                    first = Some(s.clone());
                }
                if let Ok(info) = s.GetPlaybackInfo() {
                    if info.PlaybackStatus().ok()
                        == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                    {
                        return Some(s);
                    }
                }
            }
        }
        return first;
    }

    None
}

fn handle_command(
    mgr: &GlobalSystemMediaTransportControlsSessionManager,
    preferred_source: &mut Option<String>,
    cmd: MediaCommand,
) {
    match cmd {
        MediaCommand::SelectSource(source_id) => {
            *preferred_source = source_id;
        }
        MediaCommand::TogglePlayPause => {
            if let Some(session) = pick_session(mgr, preferred_source) {
                if let Ok(op) = session.TryTogglePlayPauseAsync() {
                    let _ = op.get();
                }
            }
        }
        MediaCommand::Next => {
            if let Some(session) = pick_session(mgr, preferred_source) {
                if let Ok(op) = session.TrySkipNextAsync() {
                    let _ = op.get();
                }
            }
        }
        MediaCommand::Previous => {
            if let Some(session) = pick_session(mgr, preferred_source) {
                if let Ok(op) = session.TrySkipPreviousAsync() {
                    let _ = op.get();
                }
            }
        }
        MediaCommand::Seek(ms) => {
            if let Some(session) = pick_session(mgr, preferred_source) {
                let ticks = (ms.max(0)) * 10_000; // 100ns units
                if let Ok(op) = session.TryChangePlaybackPositionAsync(ticks) {
                    let _ = op.get();
                }
            }
        }
        MediaCommand::Refresh | MediaCommand::Shutdown => {}
    }
}

fn read_snapshot(
    mgr: &GlobalSystemMediaTransportControlsSessionManager,
    preferred_source: &Option<String>,
    cover_cache: &mut HashMap<String, Option<String>>,
) -> MediaSnapshot {
    let active_session = pick_session(mgr, preferred_source);
    let active_id = active_session
        .as_ref()
        .and_then(|s| s.SourceAppUserModelId().ok())
        .map(|h| h.to_string_lossy())
        .unwrap_or_default();

    let mut sources = Vec::new();
    if let Ok(sessions) = mgr.GetSessions() {
        let len = sessions.Size().unwrap_or(0);
        for i in 0..len {
            if let Ok(s) = sessions.GetAt(i) {
                let id = s
                    .SourceAppUserModelId()
                    .map(|h| h.to_string_lossy())
                    .unwrap_or_default();
                if id.is_empty() {
                    continue;
                }
                let st = s
                    .GetPlaybackInfo()
                    .ok()
                    .and_then(|info| info.PlaybackStatus().ok())
                    .map(map_status)
                    .unwrap_or(PlaybackStatus::Idle);
                sources.push(MediaSourceInfo {
                    display_name: prettify_source_name(&id),
                    is_active: id == active_id,
                    id,
                    status: st,
                });
            }
        }
    }

    let Some(session) = active_session else {
        return MediaSnapshot {
            sources,
            ..MediaSnapshot::default()
        };
    };

    let (mut title, mut artist, mut album, mut cover_data_url) = (
        String::new(),
        String::new(),
        String::new(),
        None,
    );

    if let Ok(op) = session.TryGetMediaPropertiesAsync() {
        if let Ok(props) = op.get() {
            title = props
                .Title()
                .map(|h| h.to_string_lossy())
                .unwrap_or_default();
            artist = props
                .Artist()
                .map(|h| h.to_string_lossy())
                .unwrap_or_default();
            album = props
                .AlbumTitle()
                .map(|h| h.to_string_lossy())
                .unwrap_or_default();

            let cache_key = format!("{active_id}::{title}::{artist}::{album}");
            if let Some(cached) = cover_cache.get(&cache_key) {
                cover_data_url = cached.clone();
            } else {
                let fetched = read_thumbnail_data_url(&props);
                // Only cache positive hits! Players like QQ Music / NetEase often attach the
                // thumbnail 200-800ms AFTER updating the title/artist.
                if fetched.is_some() {
                    cover_cache.insert(cache_key, fetched.clone());
                }
                cover_data_url = fetched;
            }
        }
    }

    if title.is_empty() {
        title = "正在播放".to_string();
    }
    if artist.is_empty() {
        artist = prettify_source_name(&active_id);
    }

    let mut status = PlaybackStatus::Idle;
    let mut can_play_pause = true;
    let mut can_next = true;
    let mut can_previous = true;
    let mut can_seek = false;

    if let Ok(info) = session.GetPlaybackInfo() {
        if let Ok(st) = info.PlaybackStatus() {
            status = map_status(st);
        }
        if let Ok(ctrl) = info.Controls() {
            can_play_pause = ctrl.IsPlayEnabled().unwrap_or(true)
                || ctrl.IsPauseEnabled().unwrap_or(true)
                || ctrl.IsPlayPauseToggleEnabled().unwrap_or(true);
            can_next = ctrl.IsNextEnabled().unwrap_or(false);
            can_previous = ctrl.IsPreviousEnabled().unwrap_or(false);
            can_seek = ctrl.IsPlaybackPositionEnabled().unwrap_or(false);
        }
    }

    let mut position_ms = 0i64;
    let mut duration_ms = 0i64;

    if let Ok(tl) = session.GetTimelineProperties() {
        let start_ticks = tl.StartTime().map(|t| t.Duration).unwrap_or(0);
        let end_ticks = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
        let pos_ticks = tl.Position().map(|t| t.Duration).unwrap_or(0);

        duration_ms = ((end_ticks - start_ticks).max(0)) / 10_000;
        let mut raw_pos_ms = ((pos_ticks - start_ticks).max(0)) / 10_000;

        // Compensate elapsed wall time since SMTC's LastUpdatedTime when actively playing
        if status == PlaybackStatus::Playing {
            if let Ok(last_upd) = tl.LastUpdatedTime() {
                // DateTime.UniversalTime is 100ns ticks since 1601-01-01
                let now_filetime_100ns = unix_ms_to_filetime_100ns(now_unix_ms());
                let delta_ms = (now_filetime_100ns - last_upd.UniversalTime) / 10_000;
                if delta_ms > 0 && delta_ms < 3_600_000 {
                    raw_pos_ms += delta_ms;
                }
            }
        }

        if duration_ms > 0 {
            position_ms = raw_pos_ms.clamp(0, duration_ms);
        } else {
            position_ms = raw_pos_ms.max(0);
        }
    }

    MediaSnapshot {
        has_session: true,
        source_name: prettify_source_name(&active_id),
        source_id: active_id,
        title,
        artist,
        album,
        cover_data_url,
        status,
        position_ms,
        duration_ms,
        timestamp_ms: now_unix_ms(),
        can_play_pause,
        can_next,
        can_previous,
        can_seek: can_seek && duration_ms > 0,
        sources,
    }
}

fn read_thumbnail_data_url(
    props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
) -> Option<String> {
    let thumb_ref = props.Thumbnail().ok()?;
    let stream = thumb_ref.OpenReadAsync().ok()?.get().ok()?;
    let content_type = stream
        .ContentType()
        .map(|h| h.to_string_lossy())
        .unwrap_or_default();

    // Always read from offset 0 via GetInputStreamAt(0) in chunks — handles players (such as
    // QQ Music / NetEase / browsers) whose stream Size() is 0, unknown, or positioned at EOF.
    let input_stream = stream.GetInputStreamAt(0).ok()?;
    let reader = DataReader::CreateDataReader(&input_stream).ok()?;
    let _ = reader.SetInputStreamOptions(windows::Storage::Streams::InputStreamOptions::Partial);

    const CHUNK_SIZE: u32 = 65_536;
    const MAX_BYTES: usize = 4 * 1024 * 1024;
    let mut bytes = Vec::with_capacity(65_536);

    loop {
        let loaded = match reader.LoadAsync(CHUNK_SIZE).and_then(|op| op.get()) {
            Ok(n) if n > 0 => n as usize,
            _ => break,
        };
        if bytes.len() + loaded > MAX_BYTES {
            break;
        }
        let start = bytes.len();
        bytes.resize(start + loaded, 0);
        if reader.ReadBytes(&mut bytes[start..]).is_err() {
            bytes.truncate(start);
            break;
        }
    }

    if bytes.len() < 16 {
        return None;
    }

    let mime = if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
        "image/png"
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if bytes.starts_with(b"RIFF") && bytes.len() > 12 && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.starts_with(b"BM") {
        "image/bmp"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if content_type.starts_with("image/") {
        content_type.as_str()
    } else {
        "image/jpeg"
    };

    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:{mime};base64,{b64}"))
}

fn map_status(s: GlobalSystemMediaTransportControlsSessionPlaybackStatus) -> PlaybackStatus {
    match s {
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing => PlaybackStatus::Playing,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused => PlaybackStatus::Paused,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Stopped => PlaybackStatus::Stopped,
        _ => PlaybackStatus::Idle,
    }
}

fn prettify_source_name(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("spotify") {
        "Spotify".to_string()
    } else if lower.contains("cloudmusic") || lower.contains("netease") {
        "网易云音乐".to_string()
    } else if lower.contains("qqmusic") {
        "QQ 音乐".to_string()
    } else if lower.contains("applemusic") || lower.contains("appleinc.applemusic") {
        "Apple Music".to_string()
    } else if lower.contains("kugou") {
        "酷狗音乐".to_string()
    } else if lower.contains("foobar") {
        "foobar2000".to_string()
    } else if lower.contains("lx-music") {
        "洛雪音乐".to_string()
    } else if lower.contains("msedge") || lower.contains("edge") {
        "Microsoft Edge".to_string()
    } else if lower.contains("chrome") {
        "Chrome".to_string()
    } else if lower.contains("firefox") {
        "Firefox".to_string()
    } else if lower.contains("potplayer") {
        "PotPlayer".to_string()
    } else if lower.contains("bilibili") {
        "哔哩哔哩".to_string()
    } else {
        let base = raw
            .rsplit(['\\', '/', '!'])
            .next()
            .unwrap_or(raw)
            .trim_end_matches(".exe")
            .trim_end_matches(".EXE");
        if base.is_empty() {
            "系统媒体".to_string()
        } else {
            base.to_string()
        }
    }
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn unix_ms_to_filetime_100ns(unix_ms: u64) -> i64 {
    // 11644473600 seconds between 1601-01-01 and 1970-01-01
    (unix_ms as i64 + 11_644_473_600_000) * 10_000
}
