"""Run from the repo root on macOS with Rust and cached serde_json. Takes two minutes."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

tauri = Path("showcase/tauri")
src = tauri / "src-tauri/src"


def check_build(root):
    app = root / "tauri"
    for folder in ("jarvis", "onboarding", "panel", "tauri/src-tauri", "tauri/sidecar"):
        (root / folder).mkdir(parents=True)
    (root / "desktop.html").touch()
    shutil.copy(tauri / "build.sh", app)
    for name in ("bundle.sh", "fetch-node.sh"):
        script = app / "sidecar" / name
        script.write_text("#!/bin/sh\nexit 0\n")
        script.chmod(0o755)
    cargo = root / "cargo"
    cargo.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
    cargo.chmod(0o755)
    env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}", APPLE_SIGNING_IDENTITY="-", TAURI_BUNDLES="")
    target = ["--target", "aarch64-apple-darwin"]
    for args in (["dev"], [], ["release", *target], target):
        expected = ["build", "--locked"] if args == ["dev"] else [
            "tauri", "build", *(target if args else []), "--", "--locked"]
        actual = subprocess.check_output(["bash", "build.sh", *args], cwd=app, env=env, text=True).splitlines()
        assert actual == expected, (args, actual, expected)
        print(args, actual, flush=True)


def check_shell(root):
    # Compile the production timeout, shutdown block and policy without starting Tauri.
    main = (src / "main.rs").read_text()
    side = (src / "sidecar.rs").read_text()
    perms = main[main.index("fn helper_perms("):].split("\n}", 1)[0] + "\n}"
    cleanup = side.split("end_orphans(pid, child.wait().ok());", 1)[1].split("if QUITTING", 1)[0]
    policy = side[side.index("fn backoff("):side.index("// macOS: the sidecar leads")]
    delays = side[side.index("const BACKOFF_SECS"):].split("\n", 1)[0]
    shutil.copy(tauri / "src-tauri/Cargo.lock", root)
    (root / "Cargo.toml").write_text('[package]\nname="shell-check"\nversion="0.1.0"\nedition="2021"\n[dependencies]\nserde_json="1"\n')
    (root / "src").mkdir()
    (root / "src/lib.rs").write_text(r"""
use std::{process::{Command, Stdio}, sync::{Mutex, atomic::{AtomicUsize, Ordering}}, thread, time::{Duration, Instant}};
use serde_json::{json, Value};
mod voice { pub fn old_cpu() -> bool { false } }
fn voice_binary() -> Option<&'static str> { Some("./helper") }
fn hide_console(cmd: &mut Command) -> &mut Command { cmd }
struct Sidecar(Mutex<Option<u8>>);
impl Sidecar { fn state<T>(&self) -> &Self { self } }
static GENERATION: AtomicUsize = AtomicUsize::new(3);
fn finish(app: &Sidecar, generation: usize) {
""" + cleanup + "}\n" + delays + policy + perms + r"""
#[test]
fn two_late_exits() {
    let app = Sidecar(Mutex::new(Some(3)));
    for old in [2, 1] {
        finish(&app, old);
        assert_eq!(*app.0.lock().unwrap(), Some(3));
    }
    finish(&app, 3);
    assert_eq!(*app.0.lock().unwrap(), None);
}
#[test]
fn window_boundary() {
    let t = Instant::now();
    for (age, expected) in [(299, 3), (300, 1), (301, 1)] {
        assert_eq!(backoff(&mut vec![t], t + Duration::from_secs(age)), Some(expected));
    }
}
fn stalled(args: &[&str], seconds: f64) {
    let start = Instant::now();
    assert_eq!(helper_perms(args), json!({"type":"perms","error":true}));
    let elapsed = start.elapsed().as_secs_f64();
    println!("{args:?} {elapsed:.3}s");
    assert!((seconds..seconds+3.).contains(&elapsed));
    let pid = std::fs::read_to_string(args[0]).unwrap();
    assert!(!Command::new("kill").args(["-0", pid.trim()]).stderr(Stdio::null()).status().unwrap().success());
}
#[test] fn probe() { stalled(&["--perms"], 15.) }
#[test] fn prompt() { stalled(&["--request", "mic"], 120.) }
#[test] fn fast() { assert_eq!(helper_perms(&["--devices"]), json!({"ok":true})); }
""")
    helper = root / "helper"
    helper.write_text("""#!/bin/sh
if [ "$1" = --devices ]; then
    echo diagnostic
    echo '{"ok":true}'
    exit 0
fi
echo $$ > "$1"
exec sleep 130
""")
    helper.chmod(0o755)
    subprocess.run(["cargo", "test", "--offline", "--lib", "--", "--test-threads=4", "--nocapture"],
                   cwd=root, check=True, timeout=180)


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    check_build(root)
    check_shell(root)
