// Operating-system encryption for AI keys and sign-in sessions on Windows (DPAPI),
// plus a one-time Chromium OSCrypt v10 reader so existing Electron users keep their
// saved AI keys and stay signed in seamlessly after upgrading to Tauri.
use crate::error::{AppError, AppResult};
use crate::paths;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use std::path::Path;

const DPAPI_PREFIX: &[u8] = b"dpapi1:";
const OSCRYPT_V10_PREFIX: &[u8] = b"v10";
const DPAPI_KEY_PREFIX: &[u8] = b"DPAPI";

pub fn is_encryption_available() -> bool {
    #[cfg(windows)]
    {
        true
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Encrypts a UTF-8 string using native Windows DPAPI (`dpapi1:` + CryptProtectData).
pub fn encrypt_string(plaintext: &str) -> AppResult<Vec<u8>> {
    let protected = dpapi_protect(plaintext.as_bytes())?;
    let mut out = Vec::with_capacity(DPAPI_PREFIX.len() + protected.len());
    out.extend_from_slice(DPAPI_PREFIX);
    out.extend_from_slice(&protected);
    Ok(out)
}

/// Decrypts a blob produced by `encrypt_string` (`dpapi1:`) OR a legacy Electron
/// `safeStorage` blob (`v10` Chromium OSCrypt using `%APPDATA%\danna\Local State`).
/// Returns `(plaintext, migrated)` where `migrated == true` indicates a legacy Electron blob
/// was decrypted and the caller should re-save it in native `dpapi1:` format.
pub fn decrypt_string(blob: &[u8]) -> AppResult<(String, bool)> {
    decrypt_string_with_local_state(blob, &paths::user_data_dir().join("Local State"))
}

pub fn decrypt_string_with_local_state(blob: &[u8], local_state_path: &Path) -> AppResult<(String, bool)> {
    if let Some(rest) = blob.strip_prefix(DPAPI_PREFIX) {
        let plain = dpapi_unprotect(rest)?;
        let text = String::from_utf8(plain)
            .map_err(|_| AppError::internal("Decrypted secret is not valid UTF-8."))?;
        return Ok((text, false));
    }

    if let Some(rest) = blob.strip_prefix(OSCRYPT_V10_PREFIX) {
        let text = decrypt_os_crypt_v10(rest, local_state_path)?;
        return Ok((text, true));
    }

    // Fallback: raw legacy DPAPI blob without prefix (Electron < v21).
    let plain = dpapi_unprotect(blob)?;
    let text = String::from_utf8(plain)
        .map_err(|_| AppError::internal("Decrypted secret is not valid UTF-8."))?;
    Ok((text, true))
}

fn decrypt_os_crypt_v10(payload: &[u8], local_state_path: &Path) -> AppResult<String> {
    if payload.len() < 12 + 16 {
        return Err(AppError::internal("Truncated Chromium OSCrypt payload."));
    }
    let raw_state = std::fs::read_to_string(local_state_path)?;
    let json: serde_json::Value = serde_json::from_str(&raw_state)?;
    let enc_b64 = json
        .get("os_crypt")
        .and_then(|v| v.get("encrypted_key"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| AppError::internal("Missing os_crypt.encrypted_key in Local State."))?;
    let enc_bytes = B64
        .decode(enc_b64)
        .map_err(|_| AppError::internal("Invalid base64 in os_crypt.encrypted_key."))?;
    let dpapi_blob = enc_bytes
        .strip_prefix(DPAPI_KEY_PREFIX)
        .ok_or_else(|| AppError::internal("Unexpected os_crypt key prefix."))?;
    let master_key = dpapi_unprotect(dpapi_blob)?;
    decrypt_aes_gcm(&master_key, &payload[..12], &payload[12..])
}

fn decrypt_aes_gcm(key: &[u8], nonce_bytes: &[u8], ciphertext: &[u8]) -> AppResult<String> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|_| AppError::internal("Invalid AES-256-GCM key length."))?;
    let nonce = Nonce::from_slice(nonce_bytes);
    let plain = cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| AppError::internal("Could not decrypt legacy OSCrypt secret."))?;
    String::from_utf8(plain).map_err(|_| AppError::internal("Decrypted OSCrypt secret is not UTF-8."))
}

#[cfg(windows)]
fn dpapi_protect(data: &[u8]) -> AppResult<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|e| AppError::internal(format!("DPAPI protect failed: {e}")))?;
        let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
        let result = slice.to_vec();
        let _ = LocalFree(HLOCAL(output.pbData as *mut _));
        Ok(result)
    }
}

#[cfg(windows)]
fn dpapi_unprotect(data: &[u8]) -> AppResult<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|e| AppError::internal(format!("DPAPI unprotect failed: {e}")))?;
        let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
        let result = slice.to_vec();
        let _ = LocalFree(HLOCAL(output.pbData as *mut _));
        Ok(result)
    }
}

#[cfg(not(windows))]
fn dpapi_protect(_data: &[u8]) -> AppResult<Vec<u8>> {
    Err(AppError::user("We could not save your key on this device."))
}

#[cfg(not(windows))]
fn dpapi_unprotect(_data: &[u8]) -> AppResult<Vec<u8>> {
    Err(AppError::user("We could not read your saved key on this device."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(windows)]
    fn round_trips_dpapi_and_migrates_os_crypt_v10() {
        let encrypted = encrypt_string("sk-test-secret-123456").unwrap();
        assert!(encrypted.starts_with(DPAPI_PREFIX));
        let (plain, migrated) = decrypt_string(&encrypted).unwrap();
        assert_eq!(plain, "sk-test-secret-123456");
        assert!(!migrated);

        // Simulate an Electron Local State + v10 OSCrypt blob.
        let dir = std::env::temp_dir().join(format!("danna-os-crypt-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let master_key = [7u8; 32];
        let protected_key = dpapi_protect(&master_key).unwrap();
        let mut with_prefix = Vec::from(DPAPI_KEY_PREFIX);
        with_prefix.extend_from_slice(&protected_key);
        let local_state = dir.join("Local State");
        std::fs::write(
            &local_state,
            serde_json::json!({ "os_crypt": { "encrypted_key": B64.encode(&with_prefix) } }).to_string(),
        )
        .unwrap();

        let cipher = Aes256Gcm::new_from_slice(&master_key).unwrap();
        let nonce_bytes = [3u8; 12];
        let ct = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), b"sk-legacy-electron-key".as_ref())
            .unwrap();
        let mut legacy_blob = Vec::from(OSCRYPT_V10_PREFIX);
        legacy_blob.extend_from_slice(&nonce_bytes);
        legacy_blob.extend_from_slice(&ct);

        let (dec, was_migrated) = decrypt_string_with_local_state(&legacy_blob, &local_state).unwrap();
        assert_eq!(dec, "sk-legacy-electron-key");
        assert!(was_migrated);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
