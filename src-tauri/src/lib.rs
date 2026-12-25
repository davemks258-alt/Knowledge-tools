mod migrations;
mod map_storage;
mod voice;

use map_storage::*;

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::Path;
use tauri::Manager;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredFile {
    hash: String,
    stored_path: String,
    size: u64,
    original_name: String,
}

/// Copy a user-picked PDF/EPUB/TXT/MD into app-data/files/<sha256> and return only its metadata.
#[tauri::command]
fn store_source_file(app: tauri::AppHandle, source_path: String) -> Result<StoredFile, String> {
    let src = Path::new(&source_path);
    let bytes = std::fs::read(src).map_err(|e| format!("读取源文件失败: {e}"))?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let hash = hex::encode(hasher.finalize());
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录: {e}"))?
        .join("files");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    let target = dir.join(&hash);
    if !target.exists() {
        std::fs::write(&target, &bytes).map_err(|e| format!("保存文件副本失败: {e}"))?;
    }
    let original_name = src
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("source")
        .to_string();
    Ok(StoredFile {
        hash,
        stored_path: target.to_string_lossy().to_string(),
        size: bytes.len() as u64,
        original_name,
    })
}

/// Read a stored source by hash for PDF.js / epub.js. Binary bytes never enter SQLite.
#[tauri::command]
fn read_stored_bytes(app: tauri::AppHandle, hash: String) -> Result<tauri::ipc::Response, String> {
    if hash.is_empty() || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("无效的文件哈希".to_string());
    }
    let path = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录: {e}"))?
        .join("files")
        .join(hash);
    let bytes = std::fs::read(path).map_err(|e| format!("读取副本失败: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(serde::Deserialize)]
struct ChatMsg {
    role: String,
    content: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiRequest {
    base_url: String,
    api_key: String,
    model: String,
    messages: Vec<ChatMsg>,
    temperature: Option<f32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiResponse {
    content: String,
    prompt_tokens: u64,
    completion_tokens: u64,
    total_tokens: u64,
    model: String,
}

/// Proxy AI chat completions through Rust to avoid WebView CORS errors.
/// The API key travels over Tauri IPC and is only sent to the configured endpoint; it is never logged.
#[tauri::command]
async fn ai_chat_completion(req: AiRequest) -> Result<AiResponse, String> {
    let base = req.base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("请先填写 Base URL".to_string());
    }
    let parsed = reqwest::Url::parse(base).map_err(|e| format!("Base URL 格式不正确: {e}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Base URL 只支持 http:// 或 https://".to_string());
    }
    let model = req.model.trim();
    if model.is_empty() {
        return Err("请先填写模型名称".to_string());
    }
    if req.messages.is_empty() {
        return Err("消息内容不能为空".to_string());
    }
    // Accept both a base URL (…/v1) and a full endpoint (…/v1/chat/completions).
    let endpoint = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(90))
        .connect_timeout(std::time::Duration::from_secs(15))
        .user_agent("KNO-OS Desktop")
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))?;

    let mut body = serde_json::json!({
        "model": model,
        "messages": req.messages.iter().map(|m| serde_json::json!({
            "role": m.role,
            "content": m.content
        })).collect::<Vec<_>>()
    });
    if let Some(t) = req.temperature {
        body["temperature"] = serde_json::json!(t);
    }

    let mut http = client
        .post(&endpoint)
        .header(reqwest::header::ACCEPT, "application/json")
        .json(&body);
    let api_key = req.api_key.trim();
    if !api_key.is_empty() {
        http = http.bearer_auth(api_key);
    }

    let resp = http.send().await.map_err(|e| format!("网络请求失败: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("读取响应失败: {e}"))?;
    if !status.is_success() {
        return Err(format!("接口返回错误 ({status}): {}", text.chars().take(400).collect::<String>()));
    }

    let val: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| format!("解析响应 JSON 失败: {e}"))?;

    let Some(choices) = val.get("choices").and_then(|c| c.as_array()) else {
        let hint = val
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .unwrap_or("响应里没有 choices");
        return Err(format!("接口响应格式不符合 OpenAI 兼容规范: {}", hint.chars().take(300).collect::<String>()));
    };
    let Some(message) = choices.first().and_then(|c| c.get("message")) else {
        return Err("接口响应里没有 choices[0].message".to_string());
    };
    // Standard OpenAI responses use a string; a few compatible providers return content parts.
    let content = match message.get("content") {
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(serde_json::Value::Array(parts)) => parts
            .iter()
            .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
            .collect::<Vec<_>>()
            .join(""),
        _ => String::new(),
    };
    if content.trim().is_empty() {
        let reason = choices
            .first()
            .and_then(|c| c.get("finish_reason"))
            .and_then(|r| r.as_str())
            .unwrap_or("unknown");
        return Err(format!(
            "接口返回成功，但回答为空（finish_reason: {reason}）。可能被内容策略拦截或模型不支持该请求。"
        ));
    }

    let usage = val.get("usage");
    let token_field = |name: &str| -> u64 {
        usage
            .and_then(|u| u.get(name))
            .and_then(|n| n.as_u64())
            .unwrap_or(0)
    };
    let prompt_tokens = token_field("prompt_tokens");
    let completion_tokens = token_field("completion_tokens");
    let total_tokens = match token_field("total_tokens") {
        0 => prompt_tokens + completion_tokens,
        n => n,
    };
    let model = val
        .get("model")
        .and_then(|m| m.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(model)
        .to_string();

    Ok(AiResponse {
        content,
        prompt_tokens,
        completion_tokens,
        total_tokens,
        model,
    })
}

fn is_valid_repo_slug(repo: &str) -> bool {
    if repo.is_empty() || repo.len() > 140 {
        return false;
    }
    let parts: Vec<&str> = repo.split('/').collect();
    if parts.len() != 2 {
        return false;
    }
    parts.iter().all(|part| {
        !part.is_empty()
            && *part != "."
            && *part != ".."
            && part.len() <= 100
            && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    })
}

/// Query GitHub's public Releases API for the latest release of a repository.
/// Uses reqwest (already used by the AI bridge) so the WebView never needs cross-origin fetch.
#[tauri::command]
async fn fetch_github_latest_release(repo: String) -> Result<String, String> {
    let repo = repo.trim();
    if !is_valid_repo_slug(repo) {
        return Err("更新仓库格式应为 owner/repo（例如 yourname/kno-os）".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(25))
        .user_agent("KNO-OS-Update-Checker")
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;
    let url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let resp = client
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .await
        .map_err(|e| format!("无法连接 GitHub（请检查网络或代理）：{e}"))?;
    let status = resp.status();
    if status.as_u16() == 404 {
        return Err("找不到这个公开仓库，或它还没有发布 Release（404）".to_string());
    }
    if status.as_u16() == 403 || status.as_u16() == 429 {
        return Err("GitHub API 暂时限流或无权限（403/429）；请稍后再试，也可以直接打开 GitHub Releases 页面".to_string());
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取 GitHub 返回内容失败：{e}"))?;
    if !status.is_success() {
        let preview: String = text.chars().take(240).collect();
        return Err(format!("GitHub 返回 {status}：{preview}"));
    }
    Ok(text)
}

/// Open a trusted GitHub URL in the user's system browser. Only https://github.com/ links are allowed.
#[tauri::command]
fn open_external_link(url: String) -> Result<(), String> {
    let url = url.trim();
    if !url.starts_with("https://github.com/")
        || url.len() > 2048
        || !url.chars().all(|c| c.is_ascii_alphanumeric() || "-._:/#?=+~@%".contains(c))
    {
        return Err("只允许打开 GitHub 的 https 链接".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("无法打开系统浏览器：{e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("无法打开系统浏览器：{e}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("无法打开系统浏览器：{e}"))?;
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // MUST run before tauri-plugin-sql so legacy kno_os.db is backed up prior to migration v2.
        .plugin(kno_pre_backup_plugin())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:kno_os.db", migrations::get_migrations())
                .build(),
        )
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ensure_storage_dirs,
            backup_storage_snapshot,
            finalize_map_file,
            discard_temp_map_file,
            trash_map_file,
            store_source_file,
            read_stored_bytes,
            ai_chat_completion,
            fetch_github_latest_release,
            open_external_link,
            voice::voice_pack_status,
            voice::voice_pack_install_zip,
            voice::voice_pack_download_install,
            voice::voice_pack_set_enabled,
            voice::voice_pack_uninstall,
            voice::voice_transcribe,
            voice::voice_start_win_h
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
