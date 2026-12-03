// Mirrors electron/errors.cjs: safe user-facing errors carry the `@@user@@` marker
// so `errorText()` in src/lib/bridge.ts shows them verbatim without leaking internals.
use serde::Serialize;
use std::fmt;

pub const USER_MARK: &str = "@@user@@";

#[derive(Debug, Clone)]
pub struct AppError {
    message: String,
    user_facing: bool,
}

impl AppError {
    pub fn user(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            user_facing: true,
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            user_facing: false,
        }
    }

    pub fn wire_message(&self) -> String {
        if self.user_facing {
            if self.message.contains(USER_MARK) {
                self.message.clone()
            } else {
                format!("{USER_MARK}{}", self.message)
            }
        } else {
            self.message.clone()
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.wire_message())
    }
}

impl std::error::Error for AppError {}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.wire_message())
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        Self::internal(err.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        Self::internal(err.to_string())
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        Self::internal(err.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
