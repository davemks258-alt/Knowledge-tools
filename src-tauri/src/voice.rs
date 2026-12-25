//! Optional offline voice pack manager + local Whisper transcription.
//! Packs are installed as data (official/manual zip), never loaded as WebView plugins.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoicePackFile { pub path: String, pub sha256: String, pub size: u64 }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoicePackManifest {
    #[serde(default)] pub schema: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default = "default_engine")] pub engine: String,
    pub binary: String,
    pub model: String,
    #[serde(default)] pub files: Vec<VoicePackFile>,
    #[serde(default)] pub license: Option<String>,
}
fn default_engine() -> String { "whisper.cpp".into() }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoicePackInfo {
    pub id: String, pub name: String, pub version: String, pub engine: String,
    pub total_bytes: u64, pub active: bool, pub license: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoicePackStatus { pub packs: Vec<VoicePackInfo>, pub active_pack_id: Option<String> }

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VoiceCatalog {
    schema: u32,
    id: String,
    version: String,
    #[serde(default)] name: String,
    #[serde(default)] zip_sha256: String,
    #[serde(default)] url: String,
    #[serde(default)] size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTranscript { pub text: String, pub pack_id: String, pub engine: String }

fn valid_segment(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}
fn valid_id(s: &str) -> bool { valid_segment(s, 64) && !s.starts_with('.') }
fn valid_rel_path(p: &str) -> bool {
    !p.is_empty() && p.len() <= 200 && !p.starts_with('/') && !p.contains('\\') && !p.contains(':')
        && p.split('/').all(|seg| !seg.is_empty() && seg != "." && seg != ".." && seg.len() <= 100)
}
fn hex64(s: &str) -> bool { s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()) }
fn sha256_hex(bytes: &[u8]) -> String { let mut h = Sha256::new(); h.update(bytes); hex::encode(h.finalize()) }
fn now_tag() -> u128 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0) }

fn voice_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("无法定位应用数据目录: {e}"))?.join("voice-packs");
    fs::create_dir_all(dir.join("packs")).map_err(|e| format!("创建语音包目录失败: {e}"))?;
    Ok(dir)
}
fn enabled_file(root: &Path) -> PathBuf { root.join("enabled.txt") }
fn read_enabled(root: &Path) -> Option<String> {
    fs::read_to_string(enabled_file(root)).ok().map(|s| s.trim().to_string()).filter(|s| valid_id(s))
}
fn write_enabled(root: &Path, id: &str) -> Result<(), String> {
    fs::write(enabled_file(root), id).map_err(|e| format!("保存语音包启用状态失败: {e}"))
}
fn pack_dir(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) { return Err("语音包 ID 不合法".into()); }
    Ok(root.join("packs").join(id))
}
fn read_manifest(dir: &Path) -> Result<VoicePackManifest, String> {
    let raw = fs::read_to_string(dir.join("manifest.json")).map_err(|e| format!("读取语音包清单失败: {e}"))?;
    let m: VoicePackManifest = serde_json::from_str(&raw).map_err(|e| format!("解析语音包清单失败: {e}"))?;
    validate_manifest(&m)?;
    Ok(m)
}
fn validate_manifest(m: &VoicePackManifest) -> Result<(), String> {
    if m.schema != 1 { return Err("不支持的语音包格式版本（需要 schema=1）".into()); }
    if !valid_id(&m.id) { return Err("语音包 id 不合法".into()); }
    if !valid_segment(&m.version, 32) { return Err("语音包版本号不合法".into()); }
    if m.name.trim().is_empty() || m.name.len() > 120 { return Err("语音包名称不合法".into()); }
    if !valid_rel_path(&m.binary) || !valid_rel_path(&m.model) { return Err("语音包清单里的文件路径不安全".into()); }
    if m.files.is_empty() { return Err("语音包清单没有文件校验信息".into()); }
    let mut has_bin = false; let mut has_model = false; let mut total: u64 = 0;
    for f in &m.files {
        if !valid_rel_path(&f.path) { return Err("语音包包含不安全的文件路径".into()); }
        if !hex64(&f.sha256) { return Err(format!("语音包文件缺少有效 SHA-256: {}", f.path)); }
        if f.path == "manifest.json" { return Err("语音包清单不能再列自身".into()); }
        if f.path == m.binary { has_bin = true; }
        if f.path == m.model { has_model = true; }
        total = total.checked_add(f.size).ok_or("语音包大小溢出")?;
        if total > 600 * 1024 * 1024 { return Err("语音包超过 600 MB 上限".into()); }
    }
    if !has_bin || !has_model { return Err("语音包清单未同时列出可执行文件与模型".into()); }
    Ok(())
}

fn install_zip_bytes(app: &tauri::AppHandle, bytes: &[u8], expected_zip_sha: Option<&str>, catalog_id: Option<&str>, catalog_version: Option<&str>) -> Result<VoicePackInfo, String> {
    if bytes.len() < 22 || bytes.len() > 600 * 1024 * 1024 { return Err("语音包 zip 大小不合法或超过 600 MB 上限".into()); }
    let actual_zip_sha = sha256_hex(bytes);
    if let Some(exp) = expected_zip_sha {
        if !exp.is_empty() && actual_zip_sha.to_lowercase() != exp.to_lowercase() { return Err(format!("语音包 zip SHA-256 校验失败：期望 {exp}，实际 {actual_zip_sha}")); }
    }
    let root = voice_root(app)?;
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("打开语音包 zip 失败: {e}"))?;
    let manifest: VoicePackManifest = {
        let mut mf = archive.by_name("manifest.json").map_err(|_| "语音包 zip 根目录缺少 manifest.json".to_string())?;
        if mf.size() > 128 * 1024 { return Err("语音包清单文件过大".into()); }
        let mut raw = String::new();
        mf.read_to_string(&mut raw).map_err(|e| format!("读取语音包清单失败: {e}"))?;
        let m: VoicePackManifest = serde_json::from_str(&raw).map_err(|e| format!("解析语音包清单失败: {e}"))?;
        validate_manifest(&m)?; m
    };
    if let Some(id) = catalog_id { if manifest.id != id { return Err("语音包清单 ID 与官方目录不一致".into()); } }
    if let Some(v) = catalog_version { if manifest.version != v { return Err("语音包清单版本与官方目录不一致".into()); } }
    let tmp = root.join(format!("tmp-{}-{}", std::process::id(), now_tag()));
    fs::create_dir_all(&tmp).map_err(|e| format!("创建临时解压目录失败: {e}"))?;
    let cleanup = |dir: &Path| { let _ = fs::remove_dir_all(dir); };
    let result: Result<(), String> = (|| {
        let mut total: u64 = 0;
        for f in &manifest.files {
            let mut zf = archive.by_name(&f.path).map_err(|_| format!("语音包缺少清单内文件: {}", f.path))?;
            if zf.size() != f.size { return Err(format!("文件大小与清单不一致: {}", f.path)); }
            let mut data = Vec::with_capacity(f.size as usize);
            zf.read_to_end(&mut data).map_err(|e| format!("解压文件失败 {}: {e}", f.path))?;
            if data.len() as u64 != f.size { return Err(format!("实际解压大小与清单不一致: {}", f.path)); }
            if sha256_hex(&data).to_lowercase() != f.sha256.to_lowercase() { return Err(format!("文件 SHA-256 校验失败: {}", f.path)); }
            total += f.size;
            let target = tmp.join(&f.path);
            if let Some(parent) = target.parent() { fs::create_dir_all(parent).map_err(|e| format!("创建语音包子目录失败: {e}"))?; }
            fs::write(&target, &data).map_err(|e| format!("写入语音包文件失败 {}: {e}", f.path))?;
        }
        fs::write(tmp.join("manifest.json"), serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?).map_err(|e| format!("写入语音包清单失败: {e}"))?;
        let final_dir = pack_dir(&root, &manifest.id)?;
        if final_dir.exists() { fs::remove_dir_all(&final_dir).map_err(|e| format!("替换旧语音包失败: {e}"))?; }
        fs::rename(&tmp, &final_dir).map_err(|e| format!("安装语音包失败: {e}"))?;
        if read_enabled(&root).is_none() { let _ = write_enabled(&root, &manifest.id); }
        let _ = total;
        Ok(())
    })();
    if let Err(e) = result { cleanup(&tmp); return Err(e); }
    let info = pack_info(&root, &manifest, read_enabled(&root).as_deref() == Some(&manifest.id));
    Ok(info)
}
fn pack_info(root: &Path, m: &VoicePackManifest, active: bool) -> VoicePackInfo {
    let total_bytes = m.files.iter().filter_map(|f| fs::metadata(root.join("packs").join(&m.id).join(&f.path)).ok().map(|x| x.len())).sum();
    VoicePackInfo { id: m.id.clone(), name: m.name.clone(), version: m.version.clone(), engine: m.engine.clone(), total_bytes, active, license: m.license.clone() }
}

#[tauri::command]
pub fn voice_pack_status(app: tauri::AppHandle) -> Result<VoicePackStatus, String> {
    let root = voice_root(&app)?;
    let active = read_enabled(&root);
    let mut packs = Vec::new();
    if let Ok(entries) = fs::read_dir(root.join("packs")) {
        for e in entries.flatten() {
            if let Ok(m) = read_manifest(&e.path()) {
                packs.push(pack_info(&root, &m, active.as_deref() == Some(&m.id)));
            }
        }
    }
    packs.sort_by(|a, b| a.name.cmp(&b.name));
    let active_pack_id = active.filter(|id| packs.iter().any(|p| &p.id == id));
    Ok(VoicePackStatus { packs, active_pack_id })
}

#[tauri::command]
pub fn voice_pack_install_zip(app: tauri::AppHandle, zip_path: String) -> Result<VoicePackInfo, String> {
    let bytes = fs::read(&zip_path).map_err(|e| format!("读取语音包 zip 失败: {e}"))?;
    install_zip_bytes(&app, &bytes, None, None, None)
}

#[tauri::command]
pub async fn voice_pack_download_install(app: tauri::AppHandle, catalog_url: String) -> Result<VoicePackInfo, String> {
    let parsed = reqwest::Url::parse(catalog_url.trim()).map_err(|e| format!("语音包目录地址无效: {e}"))?;
    if !matches!(parsed.scheme(), "https" | "http") { return Err("语音包目录只支持 https/http".into()); }
    if parsed.scheme() == "http" && parsed.host_str() != Some("127.0.0.1") && parsed.host_str() != Some("localhost") { return Err("语音包下载地址必须是 HTTPS（本机测试可用 http://127.0.0.1）".into()); }
    let client = reqwest::Client::builder().timeout(Duration::from_secs(600)).connect_timeout(Duration::from_secs(20)).user_agent("KNO-OS Voice Pack Manager").build().map_err(|e| format!("初始化下载客户端失败: {e}"))?;
    let resp = client.get(parsed).send().await.map_err(|e| format!("下载语音包目录失败: {e}"))?;
    if !resp.status().is_success() { return Err(format!("语音包目录返回错误 {}", resp.status())); }
    let catalog: VoiceCatalog = resp.json().await.map_err(|e| format!("解析语音包目录失败: {e}"))?;
    if catalog.schema != 1 { return Err("语音包目录格式版本不受支持".into()); }
    if !valid_id(&catalog.id) || !valid_segment(&catalog.version, 32) { return Err("语音包目录 id/版本不合法".into()); }
    if catalog.url.is_empty() { return Err("语音包目录缺少下载地址".into()); }
    let zip_url = reqwest::Url::parse(&catalog.url).map_err(|e| format!("语音包下载地址无效: {e}"))?;
    if !matches!(zip_url.scheme(), "https" | "http") { return Err("语音包下载地址只支持 https/http".into()); }
    if zip_url.scheme() == "http" && zip_url.host_str() != Some("127.0.0.1") && zip_url.host_str() != Some("localhost") { return Err("语音包下载地址必须是 HTTPS".into()); }
    if catalog.size_bytes > 600 * 1024 * 1024 { return Err("语音包大小超过 600 MB 上限".into()); }
    let resp = client.get(zip_url).send().await.map_err(|e| format!("下载语音包失败: {e}"))?;
    if !resp.status().is_success() { return Err(format!("语音包下载返回错误 {}", resp.status())); }
    let bytes = resp.bytes().await.map_err(|e| format!("读取语音包数据失败: {e}"))?;
    if catalog.size_bytes > 0 && bytes.len() as u64 != catalog.size_bytes { return Err("语音包大小与目录不一致".into()); }
    if catalog.zip_sha256.is_empty() || !hex64(&catalog.zip_sha256) { return Err("语音包目录缺少有效 zipSha256".into()); }
    install_zip_bytes(&app, &bytes, Some(&catalog.zip_sha256), Some(&catalog.id), Some(&catalog.version))
}

#[tauri::command]
pub fn voice_pack_set_enabled(app: tauri::AppHandle, id: String, enabled: bool) -> Result<VoicePackStatus, String> {
    let root = voice_root(&app)?;
    let dir = pack_dir(&root, &id)?;
    if !dir.join("manifest.json").is_file() { return Err("找不到要设置的语音包".into()); }
    if enabled { write_enabled(&root, &id)?; } else if read_enabled(&root).as_deref() == Some(&id) { let _ = fs::remove_file(enabled_file(&root)); }
    voice_pack_status(app)
}

#[tauri::command]
pub fn voice_pack_uninstall(app: tauri::AppHandle, id: String) -> Result<VoicePackStatus, String> {
    let root = voice_root(&app)?;
    let dir = pack_dir(&root, &id)?;
    if !dir.exists() { return Err("找不到要卸载的语音包".into()); }
    if read_enabled(&root).as_deref() == Some(&id) { let _ = fs::remove_file(enabled_file(&root)); }
    fs::remove_dir_all(&dir).map_err(|e| format!("卸载语音包失败: {e}"))?;
    voice_pack_status(app)
}

#[tauri::command]
pub fn voice_transcribe(app: tauri::AppHandle, wav_bytes: Vec<u8>, language: Option<String>) -> Result<VoiceTranscript, String> {
    if wav_bytes.len() < 44 || wav_bytes.len() > 64 * 1024 * 1024 { return Err("录音数据为空或超过 64 MB 上限".into()); }
    if &wav_bytes[0..4] != b"RIFF" || &wav_bytes[8..12] != b"WAVE" { return Err("录音不是有效的 WAV 数据".into()); }
    let root = voice_root(&app)?;
    let active = read_enabled(&root).ok_or_else(|| "还没有启用的离线语音包，请先在「语音包」里安装并启用。".to_string())?;
    let dir = pack_dir(&root, &active)?;
    let manifest = read_manifest(&dir)?;
    let bin = dir.join(&manifest.binary); let model = dir.join(&manifest.model);
    if !bin.is_file() || !model.is_file() { return Err("离线语音包文件不完整，请卸载后重新安装或修复。".into()); }
    let lang_raw = language.unwrap_or_else(|| "auto".into());
    let lang: String = lang_raw.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(12).collect();
    let lang = if lang.is_empty() { "auto".to_string() } else { lang };
    let tmp = root.join(format!("run-{}-{}", std::process::id(), now_tag()));
    fs::create_dir_all(&tmp).map_err(|e| format!("创建转写临时目录失败: {e}"))?;
    let wav_path = tmp.join("audio.wav"); let out_prefix = tmp.join("out"); let txt_path = tmp.join("out.txt");
    let run_result: Result<String, String> = (|| {
        fs::write(&wav_path, &wav_bytes).map_err(|e| format!("写入临时音频失败: {e}"))?;
        let mut cmd = std::process::Command::new(&bin);
        cmd.arg("-m").arg(&model).arg("-f").arg(&wav_path).arg("-l").arg(&lang).arg("-nt").arg("-otxt").arg("-of").arg(&out_prefix)
            .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::piped());
        #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x08000000); }
        let mut child = cmd.spawn().map_err(|e| format!("启动本地 Whisper 失败: {e}"))?;
        let start = Instant::now(); let mut timed_out = false;
        loop {
            match child.try_wait().map_err(|e| format!("等待本地 Whisper 失败: {e}"))? {
                Some(status) => { if !status.success() { let mut err = String::new(); if let Some(mut stderr) = child.stderr.take() { let _ = stderr.read_to_string(&mut err); } return Err(format!("本地 Whisper 返回错误（{}）: {}", status, err.chars().take(400).collect::<String>())); } break; }
                None => { if start.elapsed() > Duration::from_secs(180) { timed_out = true; let _ = child.kill(); let _ = child.wait(); break; } std::thread::sleep(Duration::from_millis(80)); }
            }
        }
        if timed_out { return Err("本地转写超时（180 秒）；录音太长或模型没有正常输出。".into()); }
        let text = fs::read_to_string(&txt_path).map_err(|_| "本地 Whisper 没有生成输出文本，请检查语音包是否完整。".to_string())?;
        let clean = text.trim().to_string();
        if clean.is_empty() { return Err("没有识别到语音内容，请靠近麦克风重试。".into()); }
        Ok(clean)
    })();
    let _ = fs::remove_dir_all(&tmp); // temporary audio and all whisper outputs are always deleted
    let text = run_result?;
    Ok(VoiceTranscript { text, pack_id: active, engine: manifest.engine })
}

/// Simulates the Windows Win+H dictation hotkey after the frontend has focused the target input.
/// This uses Microsoft's online system dictation; no audio is handled by KNO-OS itself.
#[tauri::command]
pub fn voice_start_win_h() -> Result<(), String> {
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn keybd_event(vk: u8, scan: u8, flags: u32, extra: usize);
        }
        unsafe {
            keybd_event(0x5B, 0, 0, 0); // Left Windows down
            keybd_event(0x48, 0, 0, 0); // H down
            keybd_event(0x48, 0, 2, 0); // H up
            keybd_event(0x5B, 0, 2, 0); // Windows up
        }
        Ok(())
    }
    #[cfg(not(windows))]
    { Err("Windows 系统听写（Win+H）仅在 Windows 上可用；请安装离线语音包。".into()) }
}
