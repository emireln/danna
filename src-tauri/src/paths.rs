// Resolves Danna's data directory (%APPDATA%\danna on Windows) so existing Electron
// databases, settings, and encrypted secrets carry over seamlessly with zero data loss.
use std::path::PathBuf;

/// Returns the user data folder shared with earlier Electron builds (`%APPDATA%\danna`).
pub fn user_data_dir() -> PathBuf {
    if let Ok(override_dir) = std::env::var("DANNA_DATA_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Some(config) = dirs::config_dir() {
        return config.join("danna");
    }
    PathBuf::from(".danna-data")
}

/// Ensures the user data directory exists on disk.
pub fn ensure_user_data_dir() -> std::io::Result<PathBuf> {
    let dir = user_data_dir();
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Atomically writes a UTF-8 file via a sibling `.tmp` file + rename.
pub fn write_atomic(target: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = target.with_extension(format!(
        "{}.tmp",
        target
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("data")
    ));
    std::fs::write(&tmp, bytes)?;
    // On Windows `rename` can fail if destination exists on some filesystems; remove first only if needed.
    if std::fs::rename(&tmp, target).is_err() {
        let _ = std::fs::remove_file(target);
        std::fs::rename(&tmp, target)?;
    }
    Ok(())
}
