// Test harness binary: speaks newline-delimited JSON over stdin/stdout to drive `danna_lib::localdb::LocalDb`
// from Node's data-parity test suite against `src/lib/data/localBackend.ts`.
use danna_lib::localdb::LocalDb;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::path::PathBuf;

fn main() {
    let db_path = std::env::args()
        .nth(1)
        .map(PathBuf::from)
        .expect("usage: localdb_cli <path-to-danna.db>");
    let db = LocalDb::new(db_path);
    let stdin = io::stdin();
    let mut stdout = io::stdout();

    for line in stdin.lock().lines() {
        let Ok(raw) = line else { break };
        if raw.trim().is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(&raw) {
            Ok(v) => v,
            Err(e) => {
                let _ = writeln!(stdout, "{}", json!({ "ok": false, "error": e.to_string() }));
                let _ = stdout.flush();
                continue;
            }
        };
        let method = req["method"].as_str().unwrap_or("");
        let args = req["args"].as_array().cloned().unwrap_or_default();
        let resp = match db.call(method, &args) {
            Ok(val) => json!({ "ok": true, "value": val }),
            Err(err) => json!({ "ok": false, "error": err.wire_message() }),
        };
        let _ = writeln!(stdout, "{resp}");
        let _ = stdout.flush();
    }
}
