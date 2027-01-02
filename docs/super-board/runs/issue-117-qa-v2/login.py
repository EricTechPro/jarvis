"""Run the login worker and its non-Mac dispatch without changing OS settings."""
from pathlib import Path
import subprocess
import tempfile

source = Path("showcase/tauri/src-tauri/src/main.rs").read_text()
worker = source[source.index("fn login_worker<"):source.index("/// Open at Login.")]
dispatch = source.split('Some("login_item") => {', 1)[1].split('Some("menu")', 1)[0]
# Exercise the Windows/Linux branch even when the host is macOS.
dispatch = dispatch.split("} else {", 1)[1].split("\n            }", 1)[0]
program = r"""
use std::{thread, time::Duration, sync::{atomic::Ordering, mpsc}};
type AppHandle = mpsc::Sender<(Option<bool>, bool)>;
thread_local! { static SAVED: std::cell::Cell<bool> = std::cell::Cell::new(false); }
fn login_item(app: &AppHandle, on: Option<bool>) {
    SAVED.with(|saved| {
        if let Some(value) = on { saved.set(value); }
        app.send((on, saved.get())).unwrap();
    });
}
fn dispatch(app: &AppHandle, on: Option<bool>) {
""" + dispatch + "\n}\n" + worker + r"""
#[test]
fn burst() {
    let (tx, rx) = mpsc::channel();
    for _ in 0..1000 {
        for request in [Some(true), None, Some(false), None] {
            dispatch(&tx, request);
        }
    }
    for _ in 0..1000 {
        for expected in [(Some(true), true), (None, true), (Some(false), false), (None, false)] {
            assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), expected);
        }
    }
}
"""
with tempfile.TemporaryDirectory() as tmp:
    src = Path(tmp) / "login.rs"
    src.write_text(program)
    binary = src.with_suffix("")
    subprocess.run(["rustc", "--edition=2021", "--test", src, "-o", binary], check=True)
    subprocess.run([binary], check=True)
