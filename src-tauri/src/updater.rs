// Mirrors electron/updater.cjs: checks GitHub releases via tauri-plugin-updater,
// announces available updates, downloads on demand, and installs on restart.
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

const FIRST_CHECK_SECS: u64 = 20;
const CHECK_EVERY_SECS: u64 = 4 * 60 * 60;

#[derive(Debug, Clone, Serialize)]
pub struct UpdateStatus {
    pub state: String,
    pub version: Option<String>,
}

struct PendingUpdate {
    bytes: Option<Vec<u8>>,
    update: tauri_plugin_updater::Update,
}

pub struct UpdateManager {
    current: Arc<Mutex<UpdateStatus>>,
    pending: Arc<Mutex<Option<PendingUpdate>>>,
}

impl UpdateManager {
    pub fn new() -> Self {
        Self {
            current: Arc::new(Mutex::new(UpdateStatus {
                state: "idle".into(),
                version: None,
            })),
            pending: Arc::new(Mutex::new(None)),
        }
    }

    pub fn status(&self) -> UpdateStatus {
        self.current.lock().unwrap().clone()
    }

    fn publish(&self, app: &AppHandle, next: UpdateStatus) {
        *self.current.lock().unwrap() = next.clone();
        let _ = app.emit("update:status", next);
    }

    pub fn start_background(self: &Arc<Self>, app: AppHandle) {
        if cfg!(debug_assertions) {
            return;
        }
        let mgr = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(FIRST_CHECK_SECS)).await;
            loop {
                let _ = mgr.check(&app).await;
                tokio::time::sleep(Duration::from_secs(CHECK_EVERY_SECS)).await;
            }
        });
    }

    pub async fn check(&self, app: &AppHandle) -> UpdateStatus {
        if cfg!(debug_assertions) {
            return UpdateStatus {
                state: "unavailable".into(),
                version: None,
            };
        }
        let updater = match app.updater() {
            Ok(u) => u,
            Err(_) => {
                return UpdateStatus {
                    state: "unavailable".into(),
                    version: None,
                };
            }
        };
        match updater.check().await {
            Ok(Some(found)) => {
                let version = found.version.clone();
                let cur = self.status();
                if (cur.state == "ready" || cur.state == "downloading")
                    && cur.version.as_deref() == Some(version.as_str())
                {
                    return cur;
                }
                *self.pending.lock().unwrap() = Some(PendingUpdate {
                    bytes: None,
                    update: found,
                });
                let next = UpdateStatus {
                    state: "available".into(),
                    version: Some(version),
                };
                self.publish(app, next.clone());
                next
            }
            Ok(None) => {
                let next = UpdateStatus {
                    state: "idle".into(),
                    version: None,
                };
                self.publish(app, next.clone());
                next
            }
            Err(_) => UpdateStatus {
                state: "failed".into(),
                version: None,
            },
        }
    }

    pub async fn download(&self, app: &AppHandle) -> UpdateStatus {
        let cur = self.status();
        if cur.state != "available" {
            return cur;
        }
        let version = cur.version.clone();
        let maybe_update = {
            let guard = self.pending.lock().unwrap();
            guard.as_ref().map(|p| p.update.clone())
        };
        let Some(update) = maybe_update else {
            return cur;
        };

        self.publish(
            app,
            UpdateStatus {
                state: "downloading".into(),
                version: version.clone(),
            },
        );

        match update.download(|_, _| {}, || {}).await {
            Ok(bytes) => {
                if let Some(slot) = self.pending.lock().unwrap().as_mut() {
                    slot.bytes = Some(bytes);
                }
                let next = UpdateStatus {
                    state: "ready".into(),
                    version,
                };
                self.publish(app, next.clone());
                next
            }
            Err(_) => {
                let next = UpdateStatus {
                    state: "available".into(),
                    version,
                };
                self.publish(app, next.clone());
                next
            }
        }
    }

    pub fn install(&self, app: &AppHandle) {
        let cur = self.status();
        if cur.state != "ready" {
            return;
        }
        let taken = self.pending.lock().unwrap().take();
        if let Some(PendingUpdate {
            bytes: Some(bytes),
            update,
            ..
        }) = taken
        {
            crate::tray::QUITTING.store(true, std::sync::atomic::Ordering::SeqCst);
            if update.install(bytes).is_ok() {
                app.restart();
            }
        }
    }
}
