// Voice helper (macOS: Apple speech; Windows: Parakeet on the PC) and the global shortcuts.

use super::*;
use std::cell::RefCell;
use std::io::{BufRead, BufReader, Write};
use std::process::Child;
use std::sync::atomic::AtomicU32;

pub(crate) const SLOT_SUMMON: usize = 0;
pub(crate) const SLOT_SNAP: usize = 1;
pub(crate) const SLOT_LIST: usize = 2;
pub(crate) const SLOT_WRITE: usize = 3;
pub(crate) const SLOT_TALK: usize = 4;
const SLOT_COUNT: usize = 5;

/// Id of the registered show/hide hotkey, read by the hotkey event handler.
static SUMMON_ID: AtomicU32 = AtomicU32::new(0);
/// Id of the registered "ask about an area" hotkey.
static SNAP_ID: AtomicU32 = AtomicU32::new(0);
static LIST_ID: AtomicU32 = AtomicU32::new(0);
/// Id of the registered "type to me" hotkey (when bound to an accelerator instead of a modifier tap).
static WRITE_ID: AtomicU32 = AtomicU32::new(0);
/// Id of the registered "talk" hotkey (when bound to an accelerator instead of a modifier pair).
static TALK_ID: AtomicU32 = AtomicU32::new(0);
/// Id of the Esc hotkey, held only while Jarvis is on screen (0 when it isn't).
static ESC_ID: AtomicU32 = AtomicU32::new(0);

static ID_SLOTS: [&AtomicU32; SLOT_COUNT] = [&SUMMON_ID, &SNAP_ID, &LIST_ID, &WRITE_ID, &TALK_ID];

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct HotkeyError {
    pub reason: &'static str,
    pub message: String,
}

impl std::fmt::Display for HotkeyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

thread_local! {
    // The hotkey manager must live on the main thread; it also owns the registered global hotkeys.
    static HOTKEYS: RefCell<Option<(global_hotkey::GlobalHotKeyManager, [Option<global_hotkey::hotkey::HotKey>; SLOT_COUNT])>> = const { RefCell::new(None) };
    // The overlays that have Jarvis (or its card, or its ask field) on screen right now.
    static ESC_UP: RefCell<std::collections::HashSet<String>> = RefCell::new(std::collections::HashSet::new());
}

pub(crate) fn voice_binary() -> Option<PathBuf> {
    helper_binary("jarvis-voice")
}

pub(crate) fn start_voice(app: &AppHandle) {
    let state = app.state::<Voice>();
    if state.0.lock().unwrap().is_some() {
        return;
    }
    let Some(bin) = voice_binary() else {
        eprintln!("voice helper not found next to the app binary");
        return;
    };
    let chord = match &*app.state::<TalkChord>().0.lock().unwrap() {
        TalkBinding::Pair(mods) if mods.len() == 2 => mods.join(","),
        TalkBinding::Hotkey(accel) if !accel.is_empty() => format!("hotkey:{accel}"),
        _ => "off".to_owned(),
    };
    let mut cmd = Command::new(bin);
    cmd.arg("--chord").arg(chord);
    if cfg!(target_os = "macos") {
        let highlight = app.state::<HighlightChord>().0.lock().unwrap().join(",");
        cmd.arg("--highlight").arg(if highlight.is_empty() { "off".to_owned() } else { highlight });
    }
    if let Some(dir) = app.state::<VoiceModel>().0.lock().unwrap().clone() {
        cmd.arg("--model").arg(dir);
    }
    // Debug builds: JARVIS_TEST_AUDIO=<wav> stands in for the microphone, to test talking with no mic (CI, Docker).
    #[cfg(debug_assertions)]
    if let Some(wav) = std::env::var_os("JARVIS_TEST_AUDIO") {
        cmd.arg("--test-audio").arg(wav);
    }
    let mut child = match hide_console(&mut cmd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(log_stdio("sidekick-voice.log")).spawn() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("voice helper failed to start: {e}");
            return;
        }
    };
    let stdout = child.stdout.take().expect("piped stdout");
    let pid = child.id();
    *state.0.lock().unwrap() = Some(child);
    let app = app.clone();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
            // Live mode: mic frames (25-50 a second) and the call's tap go straight to the sidecar from this thread,
            // not through the main thread or the setup guide.
            if let Some(m) = live_line(&msg) {
                to_sidecar(&app, &m);
                continue;
            }
            let app2 = app.clone();
            let _ = app.run_on_main_thread(move || handle_voice(&app2, msg));
        }
        // Exited: anything it was drawing is gone, so the page draws the sidekick again.
        {
            let app2 = app.clone();
            let _ = app.run_on_main_thread(move || to_sidekick_buddy(&app2, &json!({ "state": "gone" })));
        }
        // If it is still the wanted helper, it died on its own: retry a few times.
        let state = app.state::<Voice>();
        let ours = {
            let mut slot = state.0.lock().unwrap();
            let ours = slot.as_ref().map(Child::id) == Some(pid);
            if ours {
                if let Some(mut c) = slot.take() {
                    let _ = c.wait();
                }
            }
            ours
        };
        if ours && state.1.fetch_add(1, Ordering::Relaxed) < 3 {
            thread::sleep(Duration::from_secs(1));
            let app2 = app.clone();
            let _ = app.run_on_main_thread(move || start_voice(&app2));
        }
    });
}

pub(crate) fn stop_voice(app: &AppHandle) {
    let state = app.state::<Voice>();
    let child = state.0.lock().unwrap().take();
    if let Some(mut c) = child {
        let _ = c.kill();
        let _ = c.wait();
    }
    to_overlays(app, &json!({ "kind": "voice", "type": "state", "state": "idle" }));
}

pub(crate) fn to_voice(app: &AppHandle, msg: &Value) {
    if let Some(child) = app.state::<Voice>().0.lock().unwrap().as_mut() {
        if let Some(stdin) = child.stdin.as_mut() {
            let _ = writeln!(stdin, "{msg}");
        }
    }
}

/// Tell the voice helper to drop a talk-chord press that turned out to be the show/hide shortcut.
fn cancel_voice(app: &AppHandle) {
    to_voice(app, &json!({ "cmd": "cancel" }));
}

/// Global shortcuts (0 = summon, 1 = snap, 2 = list, 3 = write, 4 = talk, plus Esc while an overlay is open).
/// Must run on the main thread.
pub(crate) fn init_hotkeys(app: &AppHandle) {
    use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
    match GlobalHotKeyManager::new() {
        Ok(m) => HOTKEYS.with(|h| *h.borrow_mut() = Some((m, [None, None, None, None, None]))),
        Err(e) => return eprintln!("hotkeys unavailable: {e}"),
    }
    let app = app.clone();
    GlobalHotKeyEvent::set_event_handler(Some(move |e: GlobalHotKeyEvent| {
        let id = e.id();
        if id == 0 {
            return;
        }
        let talk = id == TALK_ID.load(Ordering::Relaxed);
        if e.state() == HotKeyState::Released {
            #[cfg(target_os = "macos")]
            if talk {
                let app2 = app.clone();
                let _ = app.run_on_main_thread(move || to_voice(&app2, &json!({ "cmd": "talk_up" })));
            }
            return;
        }
        if e.state() != HotKeyState::Pressed {
            return;
        }
        let summon = id == SUMMON_ID.load(Ordering::Relaxed);
        let snap = id == SNAP_ID.load(Ordering::Relaxed);
        let list = id == LIST_ID.load(Ordering::Relaxed);
        let write = id == WRITE_ID.load(Ordering::Relaxed);
        let esc = id == ESC_ID.load(Ordering::Relaxed);
        if esc {
            // The panel has the keyboard: Esc closes it, as it would without this hotkey.
            let app2 = app.clone();
            let _ = app.run_on_main_thread(move || {
                let panel = app2.get_webview_window(PANEL_LABEL).filter(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
                if panel.is_some() {
                    hide_panel(&app2, "esc");
                } else {
                    to_overlays(&app2, &json!({ "kind": "esc" }));
                }
            });
            return;
        }
        if talk {
            #[cfg(target_os = "macos")]
            {
                let app2 = app.clone();
                let _ = app.run_on_main_thread(move || to_voice(&app2, &json!({ "cmd": "talk_down" })));
            }
            return;
        }
        if !summon && !snap && !list && !write {
            return;
        }
        let app2 = app.clone();
        let _ = app.run_on_main_thread(move || {
            // Shortcuts may share modifiers with the talk chord; that press wasn't a request to talk.
            cancel_voice(&app2);
            if summon {
                to_overlays(&app2, &json!({ "kind": "summon" }));
            } else if list {
                to_sidecar(&app2, &json!({ "type": "show_list" }));
            } else if write {
                if !ONBOARDING.load(Ordering::Relaxed) {
                    to_sidecar(&app2, &json!({ "type": "write_tap" }));
                }
            } else {
                to_sidecar(&app2, &json!({ "type": "snap" }));
            }
        });
    }));
}

fn has_slot_collision(keys: &[Option<global_hotkey::hotkey::HotKey>], slot: usize, id: u32) -> bool {
    keys.iter().enumerate().any(|(i, k)| i != slot && k.map(|c| c.id()) == Some(id))
}

/// Unregisters a global shortcut slot and clears its ID to 0.
pub(crate) fn clear_hotkey(slot: usize) {
    let Some(id_slot) = ID_SLOTS.get(slot) else { return };
    HOTKEYS.with(|h| {
        let mut h = h.borrow_mut();
        let Some((manager, keys)) = h.as_mut() else {
            id_slot.store(0, Ordering::Relaxed);
            return;
        };
        if let Some(old) = keys[slot].take() {
            let _ = manager.unregister(old);
        }
        id_slot.store(0, Ordering::Relaxed);
    });
}

/// Swaps one global shortcut (0 = show/hide, 1 = ask about an area, 2 = show the list, 3 = type to me, 4 = talk).
/// Passing "" or "off" clears the slot. On failure (bad format, Jarvis slot clash, or another app owns it)
/// the previous working shortcut stays active and a structured error reason is returned.
pub(crate) fn set_hotkey(slot: usize, accel: &str) -> Result<(), HotkeyError> {
    use global_hotkey::hotkey::HotKey;
    if slot >= SLOT_COUNT {
        return Err(HotkeyError { reason: "invalid", message: "unknown shortcut slot".to_owned() });
    }
    let trimmed = accel.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("off") {
        clear_hotkey(slot);
        return Ok(());
    }
    let new: HotKey = trimmed.parse().map_err(|e| HotkeyError { reason: "invalid", message: format!("{e}") })?;
    let id_slot = ID_SLOTS[slot];
    HOTKEYS.with(|h| {
        let mut h = h.borrow_mut();
        let Some((manager, keys)) = h.as_mut() else {
            return Err(HotkeyError { reason: "unavailable", message: "hotkeys unavailable".to_owned() });
        };
        let current = keys[slot];
        if current.map(|c| c.id()) == Some(new.id()) {
            return Ok(());
        }
        if has_slot_collision(keys, slot, new.id()) {
            return Err(HotkeyError { reason: "jarvis_slot", message: "already used by another Jarvis shortcut".to_owned() });
        }
        if let Some(old) = current {
            let _ = manager.unregister(old);
        }
        match manager.register(new) {
            Ok(()) => {
                keys[slot] = Some(new);
                id_slot.store(new.id(), Ordering::Relaxed);
                Ok(())
            }
            Err(e) => {
                if let Some(old) = current {
                    let _ = manager.register(old);
                }
                Err(HotkeyError { reason: "external_app", message: format!("{e}") })
            }
        }
    })
}

/// Candidate accelerator strings for a slot, keeping alternative modifier combos for the preferred key first
/// followed by ergonomic slot-specific defaults that avoid common Windows/app conflicts.
pub(crate) fn candidate_accelerators(slot: usize, preferred_accel: Option<&str>) -> Vec<String> {
    use global_hotkey::hotkey::HotKey;
    let mut out = Vec::new();
    let preferred = preferred_accel.map(str::trim).filter(|s| !s.is_empty());
    if let Some(accel) = preferred {
        let last = accel.split('+').map(str::trim).rfind(|s| !s.is_empty());
        if let Some(key) = last.filter(|k| format!("Control+{k}").parse::<HotKey>().is_ok()) {
            for prefix in ["Control+Alt", "Alt+Shift", "Control+Alt+Shift", "Alt", "Control+Shift"] {
                out.push(format!("{prefix}+{key}"));
            }
        }
    }
    let fallbacks: &[&str] = match slot {
        SLOT_SUMMON => &["Control+Alt+KeyS", "Alt+Shift+KeyS", "Control+Alt+KeyJ", "Alt+KeyJ", "F9", "Control+Alt+Shift+KeyS", "F10"],
        SLOT_SNAP => &["Control+Alt+KeyA", "Alt+Shift+KeyA", "Control+Alt+KeyX", "Alt+KeyX", "F10", "Control+Alt+Shift+KeyA", "F11"],
        SLOT_LIST => &["Control+Alt+KeyL", "Alt+Shift+KeyL", "Control+Alt+KeyK", "Alt+KeyK", "F11", "Control+Alt+Shift+KeyL", "F12"],
        SLOT_WRITE => &["Control+Alt+Space", "Alt+Shift+Space", "Control+Alt+KeyW", "Alt+KeyW", "F8", "Control+Alt+Shift+Space", "F9"],
        SLOT_TALK => &["Control+Alt+Space", "Control+Alt+KeyT", "Alt+Shift+KeyT", "F8", "F9", "Control+Alt+KeyV", "Alt+KeyV"],
        _ => &["Control+Alt+KeyJ", "Alt+Shift+KeyJ", "F8", "F9"],
    };
    out.extend(fallbacks.iter().map(|s| (*s).to_owned()));
    let preferred_id = preferred.and_then(|s| s.parse::<HotKey>().ok()).map(|h| h.id());
    let mut seen = std::collections::HashSet::new();
    out.retain(|cand| {
        if let Some(p) = preferred {
            if cand.eq_ignore_ascii_case(p) {
                return false;
            }
        }
        if let Some(pid) = preferred_id {
            if cand.parse::<HotKey>().ok().map(|h| h.id()) == Some(pid) {
                return false;
            }
        }
        seen.insert(cand.to_ascii_lowercase())
    });
    out
}

fn filter_unused_candidates(candidates: &[String], taken_ids: &[u32]) -> Vec<(String, global_hotkey::hotkey::HotKey)> {
    use global_hotkey::hotkey::HotKey;
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for cand in candidates {
        let Ok(hk) = cand.parse::<HotKey>() else { continue };
        let id = hk.id();
        if taken_ids.contains(&id) || !seen.insert(id) {
            continue;
        }
        out.push((cand.clone(), hk));
    }
    out
}

fn probe_free_hotkeys_with_taken(slot: usize, preferred_accel: Option<&str>, count: usize, extra_taken: &[u32]) -> Vec<(String, u32)> {
    if count == 0 {
        return Vec::new();
    }
    let candidates = candidate_accelerators(slot, preferred_accel);
    HOTKEYS.with(|h| {
        let mut h = h.borrow_mut();
        let Some((manager, keys)) = h.as_mut() else { return Vec::new() };
        let mut taken: Vec<u32> = keys.iter().flatten().map(|k| k.id()).collect();
        taken.extend_from_slice(extra_taken);
        let valid = filter_unused_candidates(&candidates, &taken);
        let mut free = Vec::new();
        for (cand, hk) in valid {
            if manager.register(hk).is_ok() {
                let _ = manager.unregister(hk);
                free.push((cand, hk.id()));
                if free.len() >= count {
                    break;
                }
            }
        }
        free
    })
}

/// Probes candidate accelerators against the OS and returns up to `count` combinations that are currently free.
pub(crate) fn probe_free_hotkeys(slot: usize, preferred_accel: Option<&str>, count: usize) -> Vec<String> {
    probe_free_hotkeys_with_taken(slot, preferred_accel, count, &[]).into_iter().map(|(c, _)| c).collect()
}

/// Probes free combinations for every global shortcut slot on the user's machine.
pub(crate) fn probe_all_free_hotkeys(count: usize) -> Value {
    let mut out = serde_json::Map::new();
    let mut suggested_ids = Vec::new();
    for (slot, name) in [(SLOT_SUMMON, "summon"), (SLOT_SNAP, "snap"), (SLOT_LIST, "list"), (SLOT_WRITE, "write"), (SLOT_TALK, "talk")] {
        let mut items = probe_free_hotkeys_with_taken(slot, None, count, &suggested_ids);
        for (_, id) in &items {
            suggested_ids.push(*id);
        }
        if items.len() < count {
            for (cand, id) in probe_free_hotkeys_with_taken(slot, None, count, &[]) {
                if items.iter().all(|(_, existing)| *existing != id) {
                    items.push((cand, id));
                    if items.len() >= count {
                        break;
                    }
                }
            }
        }
        let list: Vec<String> = items.into_iter().map(|(c, _)| c).collect();
        out.insert(name.to_owned(), json!(list));
    }
    Value::Object(out)
}

/// Esc stops Jarvis's answer, or sends it away when it's idle (overlay host.js decides which). Global, so it
/// works without clicking Jarvis first; that means other apps don't get Esc meanwhile, so it's held only
/// while some overlay has Jarvis on screen. Must run on the main thread.
pub(crate) fn set_esc(app: &AppHandle, label: &str, on: bool) {
    use global_hotkey::hotkey::{Code, HotKey};
    let any = ESC_UP.with(|up| {
        let mut up = up.borrow_mut();
        if on {
            up.insert(label.to_owned());
        } else {
            up.remove(label);
        }
        // An overlay that closed (its screen went away) can't say it's done.
        up.retain(|l| app.get_webview_window(l).is_some());
        !up.is_empty()
    });
    HOTKEYS.with(|h| {
        let mut h = h.borrow_mut();
        let Some((manager, _)) = h.as_mut() else { return };
        let key = HotKey::new(None, Code::Escape);
        let held = ESC_ID.load(Ordering::Relaxed) != 0;
        if any && !held {
            match manager.register(key) {
                Ok(()) => ESC_ID.store(key.id(), Ordering::Relaxed),
                Err(e) => eprintln!("esc hotkey: {e}"),
            }
        } else if !any && held {
            let _ = manager.unregister(key);
            ESC_ID.store(0, Ordering::Relaxed);
            // global-hotkey's X11 backend queues the ungrab without sending it, so Esc stayed grabbed from every app
            // until the next registration grabbed it again (#67). Registering anything sends the queue: a combo no one
            // presses (it stays registered, so later calls only send the queue and report it's already there).
            #[cfg(target_os = "linux")]
            {
                use global_hotkey::hotkey::Modifiers;
                let _ = manager.register(HotKey::new(Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT | Modifiers::SUPER), Code::F12));
            }
        }
    });
}

/// Helper lines that go straight to the sidecar: `pcm` (16 kHz 16-bit mono, base64) becomes `live_pcm`;
/// `live_toggle` (a tap of the talk chord: open or hang up the call), `live_wake` (the wake word: open one),
/// `live_open` (the highlight keys held in Live: open the call so it listens), `live_cancel` (that hold was a shortcut:
/// hang up the call it opened), `live_look` (a circle drawn with the
/// highlight keys in Live, with the circled area) and `highlight` (a Classic circle with no words yet, with its area)
/// pass as is; and `sleep` (the Mac is going to sleep) becomes `system_sleep`.
fn live_line(msg: &Value) -> Option<Value> {
    match msg.get("type").and_then(Value::as_str) {
        Some("pcm") => Some(json!({ "type": "live_pcm", "data": msg.get("data") })),
        Some("live_toggle") => Some(json!({ "type": "live_toggle" })),
        // The wake word heard in Live mode with no call open: the sidecar opens one.
        Some("live_wake") => Some(json!({ "type": "live_wake" })),
        Some("live_open") => Some(json!({ "type": "live_open" })),
        // That hold was a shortcut after all: the sidecar hangs up the call it opened.
        Some("live_cancel") => Some(json!({ "type": "live_cancel" })),
        // A circle drawn with the highlight keys in a call: the circled shot goes in as a look.
        Some("live_look") => Some(json!({ "type": "live_look", "area": msg.get("area") })),
        // Classic: a circle with nothing said yet; the sidecar listens for the question about it.
        Some("highlight") => Some(json!({ "type": "highlight", "area": msg.get("area") })),
        // The Mac is going to sleep: the sidecar hangs up an open Live call.
        Some("sleep") => Some(json!({ "type": "system_sleep" })),
        _ => None,
    }
}

/// The sidecar's keybinds: the highlight pair for the voice helper (macOS), or none when it is off or missing.
pub(crate) fn highlight_mods(msg: &Value) -> Vec<String> {
    let mods: Vec<String> = msg.get("highlight").and_then(Value::as_array).map(|m| m.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect()).unwrap_or_default();
    if mods.len() == 2 { mods } else { Vec::new() }
}

fn handle_voice(app: &AppHandle, msg: Value) {
    let mut ui = msg.clone();
    ui["kind"] = json!("voice");
    if msg.get("type").and_then(Value::as_str) == Some("buddy") {
        to_sidekick_buddy(app, &msg);
        return;
    }
    // A click in another app while a drawing is up (see watch_clicks); not one on Jarvis' own cards.
    if msg.get("type").and_then(Value::as_str) == Some("click") {
        if !crate::OVERLAY_HOT.load(Ordering::Relaxed) {
            to_sidecar(app, &json!({ "type": "user_click", "x": msg.get("x"), "y": msg.get("y"), "role": msg.get("role"), "app": msg.get("app"), "acts": msg.get("acts") }));
        }
        return;
    }
    if msg.get("type").and_then(Value::as_str) == Some("ready") {
        app.state::<Voice>().1.store(0, Ordering::Relaxed);
        // A started (or restarted) helper doesn't know the picked mic yet: the sidecar sends it again.
        to_sidecar(app, &json!({ "type": "voice_ready" }));
        return;
    }
    // Windows: the pen trail while circling something (voice-win/src/ink.rs); the overlays draw it, also during setup.
    if msg.get("type").and_then(Value::as_str) == Some("ink") {
        to_overlays(app, &ui);
        return;
    }
    // While the setup guide is open, talking is just the "try it" test: it never reaches the agent.
    if ONBOARDING.load(Ordering::Relaxed) {
        // Nothing answers here, so the listening pill goes as soon as the words are in.
        if msg.get("type").and_then(Value::as_str) == Some("final") {
            to_voice(app, &json!({ "cmd": "handoff" }));
        }
        to_onboarding(app, &ui);
        return;
    }
    match msg.get("type").and_then(Value::as_str) {
        Some("state") => {
            to_overlays(app, &ui);
            to_sidecar(app, &json!({ "type": "voice_state", "state": msg.get("state") }));
        }
        Some("partial") | Some("level") => to_overlays(app, &ui),
        Some("final") => {
            to_overlays(app, &ui);
            // area: the part of the screen marked with the pen while talking (a PNG, its rect and the strokes).
            to_sidecar(app, &json!({ "type": "voice", "text": msg.get("text"), "area": msg.get("area"), "ms": msg.get("ms"), "via": msg.get("via") }));
        }
        Some("error") => {
            let mut m = msg.clone();
            m["type"] = json!("voice_error");
            to_sidecar(app, &m);
        }
        // The speech language the helper settled on: its engine, and whether Apple's servers do the recognising.
        Some("lang") => {
            let mut m = msg.clone();
            m["type"] = json!("voice_lang");
            to_sidecar(app, &m);
        }
        // The mic list, for the panel's picker.
        Some("mics") => {
            let mut m = msg.clone();
            m["type"] = json!("voice_mics");
            to_sidecar(app, &m);
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_mic_frames_go_to_the_sidecar_as_live_pcm() {
        let msg = json!({ "type": "pcm", "data": "AQACAA==" });
        assert_eq!(live_line(&msg), Some(json!({ "type": "live_pcm", "data": "AQACAA==" })));
    }

    #[test]
    fn sleep_goes_to_the_sidecar_as_system_sleep() {
        assert_eq!(live_line(&json!({ "type": "sleep" })), Some(json!({ "type": "system_sleep" })));
    }

    #[test]
    fn a_live_tap_goes_to_the_sidecar() {
        assert_eq!(live_line(&json!({ "type": "live_toggle" })), Some(json!({ "type": "live_toggle" })));
    }

    #[test]
    fn a_live_wake_goes_to_the_sidecar() {
        assert_eq!(live_line(&json!({ "type": "live_wake" })), Some(json!({ "type": "live_wake" })));
    }

    #[test]
    fn a_live_circle_goes_to_the_sidecar_with_its_area() {
        let area = json!({ "file": "/tmp/sidekick-marked-1.png", "rect": [0, 0, 320, 220], "strokes": [[[1, 2]]] });
        assert_eq!(live_line(&json!({ "type": "live_look", "area": area })), Some(json!({ "type": "live_look", "area": area })));
    }

    #[test]
    fn a_highlight_hold_in_live_opens_the_call() {
        assert_eq!(live_line(&json!({ "type": "live_open" })), Some(json!({ "type": "live_open" })));
    }

    #[test]
    fn a_highlight_hold_that_was_a_shortcut_cancels_the_call_it_opened() {
        assert_eq!(live_line(&json!({ "type": "live_cancel" })), Some(json!({ "type": "live_cancel" })));
    }

    #[test]
    fn a_classic_highlight_with_no_words_goes_to_the_sidecar_with_its_area() {
        let area = json!({ "file": "/tmp/sidekick-marked-2.png", "rect": [0, 0, 320, 220], "strokes": [[[1, 2]]] });
        assert_eq!(live_line(&json!({ "type": "highlight", "area": area })), Some(json!({ "type": "highlight", "area": area })));
    }

    #[test]
    fn the_keybinds_highlight_pair_goes_to_the_helper() {
        let on = json!({ "type": "keybinds", "talk": ["control", "option"], "highlight": ["control", "command"] });
        assert_eq!(highlight_mods(&on), vec!["control".to_owned(), "command".to_owned()]);
        // Off (both fallbacks taken), missing (not a Mac) or not a pair: no highlight keys.
        for off in [json!({ "highlight": null }), json!({}), json!({ "highlight": ["control"] }), json!({ "highlight": "control+command" })] {
            assert!(highlight_mods(&off).is_empty(), "{off}");
        }
    }

    #[test]
    fn other_helper_lines_take_the_usual_path() {
        assert_eq!(live_line(&json!({ "type": "final", "text": "hi" })), None);
    }

    #[test]
    fn candidate_accelerators_prioritize_same_key_variants_and_skip_preferred() {
        let cands = candidate_accelerators(SLOT_SNAP, Some("Control+Shift+KeyA"));
        assert!(!cands.iter().any(|c| c.eq_ignore_ascii_case("Control+Shift+KeyA")), "must skip the failing combo");
        assert!(cands.iter().take(4).any(|c| c == "Control+Alt+KeyA"), "keeps the preferred key with safer modifiers first");
        assert!(cands.contains(&"F10".to_owned()), "includes standalone function key fallback");
        // No duplicates (case-insensitive).
        let lower: std::collections::HashSet<String> = cands.iter().map(|s| s.to_ascii_lowercase()).collect();
        assert_eq!(lower.len(), cands.len());
    }

    #[test]
    fn candidate_accelerators_work_for_write_and_talk_slots() {
        let w = candidate_accelerators(SLOT_WRITE, None);
        assert!(w.contains(&"Control+Alt+Space".to_owned()));
        assert!(w.contains(&"F8".to_owned()));
        let t = candidate_accelerators(SLOT_TALK, Some("F8"));
        assert!(!t.iter().any(|c| c.eq_ignore_ascii_case("F8")));
        assert!(t.contains(&"Control+Alt+Space".to_owned()));
    }

    #[test]
    fn multi_slot_collision_and_unused_candidate_filtering() {
        use global_hotkey::hotkey::HotKey;
        let hk_summon: HotKey = "Control+Alt+KeyS".parse().unwrap();
        let hk_write: HotKey = "Control+Alt+Space".parse().unwrap();
        let hk_talk: HotKey = "F8".parse().unwrap();
        let slots = [Some(hk_summon), None, None, Some(hk_write), Some(hk_talk)];

        assert!(has_slot_collision(&slots, SLOT_SNAP, hk_summon.id()));
        assert!(has_slot_collision(&slots, SLOT_SNAP, hk_write.id()));
        assert!(has_slot_collision(&slots, SLOT_SNAP, hk_talk.id()));
        assert!(!has_slot_collision(&slots, SLOT_SUMMON, hk_summon.id()), "same slot is not a collision");

        let cands = vec![
            "Control+Alt+KeyS".to_owned(),
            "Alt+Control+KeyS".to_owned(), // same HotKey id as Control+Alt+KeyS
            "Control+Alt+KeyX".to_owned(),
            "Alt+Control+KeyX".to_owned(), // duplicate id in candidates
            "not-a-valid-key".to_owned(),
            "F9".to_owned(),
        ];
        let filtered = filter_unused_candidates(&cands, &[hk_summon.id(), hk_write.id()]);
        let names: Vec<String> = filtered.into_iter().map(|(s, _)| s).collect();
        assert_eq!(names, vec!["Control+Alt+KeyX".to_owned(), "F9".to_owned()]);
    }

    #[test]
    fn global_hotkey_parses_function_keys_space_and_punctuation() {
        use global_hotkey::hotkey::HotKey;
        for accel in ["F8", "F12", "Control+Alt+Space", "Alt+Space", "Control+Shift+Backquote", "Alt+Shift+Slash", "Command+Period"] {
            assert!(accel.parse::<HotKey>().is_ok(), "should parse {accel}");
        }
    }

    #[test]
    fn set_hotkey_returns_structured_errors_for_bad_slot_format_or_unavailable_manager() {
        assert_eq!(set_hotkey(99, "Control+Alt+KeyS").unwrap_err().reason, "invalid");
        assert_eq!(set_hotkey(SLOT_WRITE, "NotAMod+KeyZ").unwrap_err().reason, "invalid");
        assert_eq!(set_hotkey(SLOT_WRITE, "Control+Alt+Space").unwrap_err().reason, "unavailable");
    }
}
