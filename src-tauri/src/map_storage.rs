use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageDirs {
    pub base_dir: String,
    pub maps_dir: String,
    pub trash_dir: String,
    pub backups_dir: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub backup_dir: String,
    pub file_count: usize,
}

fn unix_stamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn is_valid_map_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn is_valid_tag(tag: &str) -> bool {
    !tag.is_empty()
        && tag.len() <= 48
        && !tag.contains("..")
        && tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
}

/// Match tauri-plugin-sql's base directory (app_config_dir; same as app_data_dir on Windows).
fn db_base_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|e| format!("无法定位应用数据库目录: {e}"))
}

fn copy_file_checked(src: &Path, dest: &Path) -> Result<u64, String> {
    let src_len = std::fs::metadata(src)
        .map_err(|e| format!("读取源文件信息失败 ({}): {e}", src.display()))?
        .len();
    std::fs::copy(src, dest)
        .map_err(|e| format!("复制文件失败 ({} -> {}): {e}", src.display(), dest.display()))?;
    let dest_len = std::fs::metadata(dest)
        .map_err(|e| format!("校验备份文件失败 ({}): {e}", dest.display()))?
        .len();
    if src_len > 0 && dest_len == 0 {
        return Err(format!("备份文件为空，已中止: {}", dest.display()));
    }
    Ok(dest_len)
}

fn move_file_safe(src: &Path, dest: &Path) -> Result<(), String> {
    if std::fs::rename(src, dest).is_ok() {
        return Ok(());
    }
    copy_file_checked(src, dest)?;
    std::fs::remove_file(src)
        .map_err(|e| format!("已复制到回收目录，但移除原文件失败 ({}): {e}", src.display()))?;
    Ok(())
}

fn pre_backup_kno_os(app: &tauri::AppHandle) -> Result<(), String> {
    let base = db_base_dir(app)?;
    let db_path = base.join("kno_os.db");
    if !db_path.exists() {
        return Ok(());
    }
    let backups_dir = base.join("backups");
    std::fs::create_dir_all(&backups_dir).map_err(|e| format!("创建备份目录失败: {e}"))?;
    let marker = backups_dir.join(".pre-0.10.0-done");
    if marker.exists() {
        return Ok(());
    }
    let ts = unix_stamp();
    let dest_dir = backups_dir.join(format!("pre-0.10.0-{ts}"));
    std::fs::create_dir_all(&dest_dir).map_err(|e| format!("创建升级前备份目录失败: {e}"))?;
    copy_file_checked(&db_path, &dest_dir.join("kno_os.db"))?;
    for ext in ["-wal", "-shm"] {
        let side = base.join(format!("kno_os.db{ext}"));
        if side.exists() {
            copy_file_checked(&side, &dest_dir.join(format!("kno_os.db{ext}")))?;
        }
    }
    let maps_dir = base.join("maps");
    if maps_dir.exists() {
        let dest_maps = dest_dir.join("maps");
        std::fs::create_dir_all(&dest_maps).map_err(|e| format!("创建备份 maps 目录失败: {e}"))?;
        for entry in std::fs::read_dir(&maps_dir).map_err(|e| format!("读取 maps 目录失败: {e}"))? {
            let entry = entry.map_err(|e| format!("读取 maps 条目失败: {e}"))?;
            let path = entry.path();
            if path.is_file() {
                if let Some(name) = path.file_name() {
                    copy_file_checked(&path, &dest_maps.join(name))?;
                }
            }
        }
    }
    std::fs::write(&marker, format!("backed_up_at={ts}\ndir={}\n", dest_dir.to_string_lossy()))
        .map_err(|e| format!("写入升级前备份标记失败: {e}"))?;
    Ok(())
}

pub fn kno_pre_backup_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("kno-pre-backup")
        .setup(|app, _api| {
            pre_backup_kno_os(app).map_err(|e| Box::<dyn std::error::Error>::from(e))?;
            Ok(())
        })
        .build()
}

#[tauri::command]
pub fn ensure_storage_dirs(app: tauri::AppHandle) -> Result<StorageDirs, String> {
    let base = db_base_dir(&app)?;
    let maps = base.join("maps");
    let trash = base.join("maps-trash");
    let backups = base.join("backups");
    std::fs::create_dir_all(&maps).map_err(|e| format!("创建 maps 目录失败: {e}"))?;
    std::fs::create_dir_all(&trash).map_err(|e| format!("创建 maps-trash 目录失败: {e}"))?;
    std::fs::create_dir_all(&backups).map_err(|e| format!("创建 backups 目录失败: {e}"))?;
    Ok(StorageDirs {
        base_dir: base.to_string_lossy().to_string(),
        maps_dir: maps.to_string_lossy().to_string(),
        trash_dir: trash.to_string_lossy().to_string(),
        backups_dir: backups.to_string_lossy().to_string(),
    })
}

/// Back up kno_os.db and every maps/*.db (excluding *.migrating) into backups/<tag>-<timestamp>/.
#[tauri::command]
pub fn backup_storage_snapshot(app: tauri::AppHandle, tag: String) -> Result<BackupResult, String> {
    let clean_tag = tag.trim();
    if !is_valid_tag(clean_tag) {
        return Err("无效的备份标签".to_string());
    }
    let base = db_base_dir(&app)?;
    let backups = base.join("backups");
    let dest_dir = backups.join(format!("{clean_tag}-{}", unix_stamp()));
    std::fs::create_dir_all(&dest_dir).map_err(|e| format!("创建备份目录失败: {e}"))?;

    let mut file_count = 0usize;
    let main_db = base.join("kno_os.db");
    if main_db.exists() {
        copy_file_checked(&main_db, &dest_dir.join("kno_os.db"))?;
        file_count += 1;
        for ext in ["-wal", "-shm"] {
            let side = base.join(format!("kno_os.db{ext}"));
            if side.exists() {
                copy_file_checked(&side, &dest_dir.join(format!("kno_os.db{ext}")))?;
                file_count += 1;
            }
        }
    }

    let maps = base.join("maps");
    if maps.exists() {
        let dest_maps = dest_dir.join("maps");
        std::fs::create_dir_all(&dest_maps).map_err(|e| format!("创建备份 maps 目录失败: {e}"))?;
        for entry in std::fs::read_dir(&maps).map_err(|e| format!("读取 maps 目录失败: {e}"))? {
            let entry = entry.map_err(|e| format!("读取 maps 条目失败: {e}"))?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name_os) = path.file_name() else { continue; };
            let name = name_os.to_string_lossy();
            if name.contains(".migrating") {
                continue;
            }
            if name.ends_with(".db") || name.ends_with(".db-wal") || name.ends_with(".db-shm") {
                copy_file_checked(&path, &dest_maps.join(name_os))?;
                file_count += 1;
            }
        }
    }

    if main_db.exists() && file_count == 0 {
        return Err("备份未写入任何文件，已中止".to_string());
    }
    Ok(BackupResult {
        backup_dir: dest_dir.to_string_lossy().to_string(),
        file_count,
    })
}

/// Atomically promote maps/<map_id>.db.migrating to maps/<map_id>.db after verification.
#[tauri::command]
pub fn finalize_map_file(app: tauri::AppHandle, map_id: String) -> Result<String, String> {
    let id = map_id.trim();
    if !is_valid_map_id(id) {
        return Err("无效的知识网 ID".to_string());
    }
    let maps = db_base_dir(&app)?.join("maps");
    let src = maps.join(format!("{id}.db.migrating"));
    let dest = maps.join(format!("{id}.db"));
    if !src.exists() {
        return Err(format!("找不到待切换的临时网文件: {id}.db.migrating"));
    }
    let src_len = std::fs::metadata(&src)
        .map_err(|e| format!("读取临时网文件失败: {e}"))?
        .len();
    if src_len == 0 {
        return Err(format!("临时网文件为空，拒绝切换: {id}.db.migrating"));
    }
    for ext in ["-wal", "-shm"] {
        let stale = maps.join(format!("{id}.db{ext}"));
        if stale.exists() {
            std::fs::remove_file(&stale)
                .map_err(|e| format!("清理旧 {id}.db{ext} 失败（文件可能仍被占用）: {e}"))?;
        }
    }
    move_file_safe(&src, &dest)?;
    for ext in ["-wal", "-shm"] {
        let temp_side = maps.join(format!("{id}.db.migrating{ext}"));
        if temp_side.exists() {
            let _ = std::fs::remove_file(&temp_side);
        }
    }
    Ok(dest.to_string_lossy().to_string())
}

/// Remove maps/<map_id>.db.migrating (and any -wal/-shm) after a failed migration attempt.
#[tauri::command]
pub fn discard_temp_map_file(app: tauri::AppHandle, map_id: String) -> Result<(), String> {
    let id = map_id.trim();
    if !is_valid_map_id(id) {
        return Err("无效的知识网 ID".to_string());
    }
    let maps = db_base_dir(&app)?.join("maps");
    for suffix in ["", "-wal", "-shm"] {
        let p = maps.join(format!("{id}.db.migrating{suffix}"));
        if p.exists() {
            std::fs::remove_file(&p).map_err(|e| format!("清理临时网文件失败: {e}"))?;
        }
    }
    Ok(())
}

/// Move maps/<map_id>.db (and any -wal/-shm) to maps-trash/<map_id>-<ts>.db instead of hard deleting.
#[tauri::command]
pub fn trash_map_file(app: tauri::AppHandle, map_id: String) -> Result<Option<String>, String> {
    let id = map_id.trim();
    if !is_valid_map_id(id) {
        return Err("无效的知识网 ID".to_string());
    }
    let base = db_base_dir(&app)?;
    let src = base.join("maps").join(format!("{id}.db"));
    if !src.exists() {
        return Ok(None);
    }
    let trash = base.join("maps-trash");
    std::fs::create_dir_all(&trash).map_err(|e| format!("创建 maps-trash 目录失败: {e}"))?;
    let ts = unix_stamp();
    let dest = trash.join(format!("{id}-{ts}.db"));
    move_file_safe(&src, &dest)?;
    for ext in ["-wal", "-shm"] {
        let side = base.join("maps").join(format!("{id}.db{ext}"));
        if side.exists() {
            let _ = move_file_safe(&side, &trash.join(format!("{id}-{ts}.db{ext}")));
        }
    }
    Ok(Some(dest.to_string_lossy().to_string()))
}
