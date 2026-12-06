// The talk chord (Win32 key state on Windows, the X server's on Linux X11 sessions) and the Windows microphone
// privacy switches.
// Modifier bits: control, option (Alt), shift, command (Win), the same names the Mac helper uses.

pub const CONTROL: u8 = 1;
pub const OPTION: u8 = 2;
pub const SHIFT: u8 = 4;
pub const COMMAND: u8 = 8;

pub fn mask(names: &[String]) -> Option<u8> {
    let mut m = 0u8;
    for n in names {
        m |= match n.to_lowercase().as_str() {
            "control" | "ctrl" => CONTROL,
            "option" | "alt" => OPTION,
            "shift" => SHIFT,
            "command" | "cmd" | "win" | "super" | "meta" => COMMAND,
            _ => return None,
        };
    }
    (names.len() == 2 && m.count_ones() == 2).then_some(m)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum KeyCode {
    KeyA, KeyB, KeyC, KeyD, KeyE, KeyF, KeyG, KeyH, KeyI, KeyJ, KeyK, KeyL, KeyM,
    KeyN, KeyO, KeyP, KeyQ, KeyR, KeyS, KeyT, KeyU, KeyV, KeyW, KeyX, KeyY, KeyZ,
    Digit0, Digit1, Digit2, Digit3, Digit4, Digit5, Digit6, Digit7, Digit8, Digit9,
    F1, F2, F3, F4, F5, F6, F7, F8, F9, F10, F11, F12,
    Space, Backquote, Minus, Equal, BracketLeft, BracketRight, Backslash, Semicolon, Quote, Comma, Period, Slash,
}

impl KeyCode {
    pub fn parse(s: &str) -> Option<Self> {
        use KeyCode::*;
        Some(match s {
            "KeyA" | "A" => KeyA, "KeyB" | "B" => KeyB, "KeyC" | "C" => KeyC, "KeyD" | "D" => KeyD,
            "KeyE" | "E" => KeyE, "KeyF" | "F" => KeyF, "KeyG" | "G" => KeyG, "KeyH" | "H" => KeyH,
            "KeyI" | "I" => KeyI, "KeyJ" | "J" => KeyJ, "KeyK" | "K" => KeyK, "KeyL" | "L" => KeyL,
            "KeyM" | "M" => KeyM, "KeyN" | "N" => KeyN, "KeyO" | "O" => KeyO, "KeyP" | "P" => KeyP,
            "KeyQ" | "Q" => KeyQ, "KeyR" | "R" => KeyR, "KeyS" | "S" => KeyS, "KeyT" | "T" => KeyT,
            "KeyU" | "U" => KeyU, "KeyV" | "V" => KeyV, "KeyW" | "W" => KeyW, "KeyX" | "X" => KeyX,
            "KeyY" | "Y" => KeyY, "KeyZ" | "Z" => KeyZ,
            "Digit0" | "0" => Digit0, "Digit1" | "1" => Digit1, "Digit2" | "2" => Digit2, "Digit3" | "3" => Digit3,
            "Digit4" | "4" => Digit4, "Digit5" | "5" => Digit5, "Digit6" | "6" => Digit6, "Digit7" | "7" => Digit7,
            "Digit8" | "8" => Digit8, "Digit9" | "9" => Digit9,
            "F1" => F1, "F2" => F2, "F3" => F3, "F4" => F4, "F5" => F5, "F6" => F6,
            "F7" => F7, "F8" => F8, "F9" => F9, "F10" => F10, "F11" => F11, "F12" => F12,
            "Space" => Space, "Backquote" => Backquote, "Minus" => Minus, "Equal" => Equal,
            "BracketLeft" => BracketLeft, "BracketRight" => BracketRight, "Backslash" => Backslash,
            "Semicolon" => Semicolon, "Quote" => Quote, "Comma" => Comma, "Period" => Period, "Slash" => Slash,
            _ => return None,
        })
    }

    pub fn is_fn(self) -> bool {
        use KeyCode::*;
        matches!(self, F1 | F2 | F3 | F4 | F5 | F6 | F7 | F8 | F9 | F10 | F11 | F12)
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn win_vk(self) -> i32 {
        use KeyCode::*;
        match self {
            KeyA => 0x41, KeyB => 0x42, KeyC => 0x43, KeyD => 0x44, KeyE => 0x45, KeyF => 0x46, KeyG => 0x47,
            KeyH => 0x48, KeyI => 0x49, KeyJ => 0x4A, KeyK => 0x4B, KeyL => 0x4C, KeyM => 0x4D, KeyN => 0x4E,
            KeyO => 0x4F, KeyP => 0x50, KeyQ => 0x51, KeyR => 0x52, KeyS => 0x53, KeyT => 0x54, KeyU => 0x55,
            KeyV => 0x56, KeyW => 0x57, KeyX => 0x58, KeyY => 0x59, KeyZ => 0x5A,
            Digit0 => 0x30, Digit1 => 0x31, Digit2 => 0x32, Digit3 => 0x33, Digit4 => 0x34,
            Digit5 => 0x35, Digit6 => 0x36, Digit7 => 0x37, Digit8 => 0x38, Digit9 => 0x39,
            F1 => 0x70, F2 => 0x71, F3 => 0x72, F4 => 0x73, F5 => 0x74, F6 => 0x75,
            F7 => 0x76, F8 => 0x77, F9 => 0x78, F10 => 0x79, F11 => 0x7A, F12 => 0x7B,
            Space => 0x20, Backquote => 0xC0, Minus => 0xBD, Equal => 0xBB,
            BracketLeft => 0xDB, BracketRight => 0xDD, Backslash => 0xDC,
            Semicolon => 0xBA, Quote => 0xDE, Comma => 0xBC, Period => 0xBE, Slash => 0xBF,
        }
    }

    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub fn x11_keysym(self) -> u32 {
        use KeyCode::*;
        match self {
            KeyA => 0x0061, KeyB => 0x0062, KeyC => 0x0063, KeyD => 0x0064, KeyE => 0x0065, KeyF => 0x0066, KeyG => 0x0067,
            KeyH => 0x0068, KeyI => 0x0069, KeyJ => 0x006A, KeyK => 0x006B, KeyL => 0x006C, KeyM => 0x006D, KeyN => 0x006E,
            KeyO => 0x006F, KeyP => 0x0070, KeyQ => 0x0071, KeyR => 0x0072, KeyS => 0x0073, KeyT => 0x0074, KeyU => 0x0075,
            KeyV => 0x0076, KeyW => 0x0077, KeyX => 0x0078, KeyY => 0x0079, KeyZ => 0x007A,
            Digit0 => 0x0030, Digit1 => 0x0031, Digit2 => 0x0032, Digit3 => 0x0033, Digit4 => 0x0034,
            Digit5 => 0x0035, Digit6 => 0x0036, Digit7 => 0x0037, Digit8 => 0x0038, Digit9 => 0x0039,
            F1 => 0xFFBE, F2 => 0xFFBF, F3 => 0xFFC0, F4 => 0xFFC1, F5 => 0xFFC2, F6 => 0xFFC3,
            F7 => 0xFFC4, F8 => 0xFFC5, F9 => 0xFFC6, F10 => 0xFFC7, F11 => 0xFFC8, F12 => 0xFFC9,
            Space => 0x0020, Backquote => 0x0060, Minus => 0x002D, Equal => 0x003D,
            BracketLeft => 0x005B, BracketRight => 0x005D, Backslash => 0x005C,
            Semicolon => 0x003B, Quote => 0x0027, Comma => 0x002C, Period => 0x002E, Slash => 0x002F,
        }
    }
}

/// How the user triggers voice input from the keyboard: off, a 2-modifier pair, or a custom hotkey combo.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Trigger {
    Off,
    Chord(u8),
    Hotkey { mods: u8, key: KeyCode },
}

/// Parses an accelerator string like "Control+Alt+Space" or "F8" into a `Trigger::Hotkey`.
pub fn parse_hotkey(accel: &str) -> Option<Trigger> {
    let parts: Vec<&str> = accel.split('+').map(str::trim).filter(|s| !s.is_empty()).collect();
    let (key_part, mod_parts) = parts.split_last()?;
    let key = KeyCode::parse(key_part)?;
    let mut mods = 0u8;
    for m in mod_parts {
        mods |= match m.to_lowercase().as_str() {
            "control" | "ctrl" => CONTROL,
            "option" | "alt" => OPTION,
            "shift" => SHIFT,
            "command" | "cmd" | "win" | "super" | "meta" => COMMAND,
            _ => return None,
        };
    }
    if mods & (CONTROL | OPTION | COMMAND) == 0 && !(mods == 0 && key.is_fn()) {
        return None;
    }
    Some(Trigger::Hotkey { mods, key })
}

pub struct Held {
    pub mods: u8,
    // Right Alt is AltGr on many layouts (Windows reports it as Ctrl+Alt), used to type characters such
    // as @ or €. It never counts as the chord's Alt, and holding it blocks a talk.
    pub altgr: bool,
}

#[cfg(windows)]
mod imp {
    use super::*;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

    fn down(vk: i32) -> bool {
        // SAFETY: plain Win32 call with a virtual-key code; no pointers involved.
        unsafe { (GetAsyncKeyState(vk) as u16) & 0x8000 != 0 }
    }

    const VK_SHIFT: i32 = 0x10;
    const VK_CONTROL: i32 = 0x11;
    const VK_LMENU: i32 = 0xA4;
    const VK_RMENU: i32 = 0xA5;
    const VK_LWIN: i32 = 0x5B;
    const VK_RWIN: i32 = 0x5C;

    pub fn held() -> Held {
        let mut mods = 0;
        if down(VK_CONTROL) {
            mods |= CONTROL;
        }
        if down(VK_LMENU) {
            mods |= OPTION;
        }
        if down(VK_SHIFT) {
            mods |= SHIFT;
        }
        if down(VK_LWIN) || down(VK_RWIN) {
            mods |= COMMAND;
        }
        Held { mods, altgr: down(VK_RMENU) }
    }

    pub fn key_down(key: KeyCode) -> bool {
        down(key.win_vk())
    }

    /// Any non-modifier key held (mouse buttons don't count), optionally ignoring the active hotkey's own key.
    pub fn other_key_down_except(skip: Option<KeyCode>) -> bool {
        let skip_vk = skip.map(KeyCode::win_vk);
        (0x08..=0xFE)
            .filter(|vk| !matches!(vk, 0x10..=0x12 | 0x5B | 0x5C | 0xA0..=0xA5) && skip_vk != Some(*vk))
            .any(down)
    }

    pub fn other_key_down() -> bool {
        other_key_down_except(None)
    }

    /// Windows has no prompt for desktop apps: the microphone is either allowed or switched off in
    /// Settings > Privacy & security > Microphone (for the whole PC, for this user, or for desktop apps).
    pub fn mic_allowed() -> bool {
        use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
        const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let denied = |root: HKEY, sub: &str| {
            let (sub, name) = (wide(sub), wide("Value"));
            let mut buf = [0u16; 16];
            let mut size = (buf.len() * 2) as u32;
            // SAFETY: valid NUL-terminated strings and a buffer whose byte size is passed in `size`.
            let rc = unsafe { RegGetValueW(root, sub.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size) };
            rc == 0 && String::from_utf16_lossy(&buf[..(size as usize / 2).saturating_sub(1)]).eq_ignore_ascii_case("Deny")
        };
        !(denied(HKEY_LOCAL_MACHINE, KEY) || denied(HKEY_CURRENT_USER, KEY) || denied(HKEY_CURRENT_USER, &format!(r"{KEY}\NonPackaged")))
    }
}

/// X11's modifier state (Shift 1, Control 4, Mod1 = Alt 8, Mod4 = Super 64) as the chord's bits. Lock, Num Lock
/// and Mod5 (AltGr, which X11 doesn't report as Ctrl+Alt) aren't part of any chord.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn mods_from_x11(mask: u16) -> u8 {
    let mut mods = 0;
    for (bit, m) in [(0x04, CONTROL), (0x08, OPTION), (0x01, SHIFT), (0x40, COMMAND)] {
        if mask & bit != 0 {
            mods |= m;
        }
    }
    mods
}

/// Any key held that isn't a modifier (or an optional skipped keycode): X11's key bitmap (one bit per keycode),
/// less the keycodes in its modifier map.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn other_key(keymap: &[u8], modifiers: &[u8], skip: Option<u8>) -> bool {
    (8..keymap.len() * 8).any(|k| {
        let kc = k as u8;
        keymap[k / 8] & (1 << (k % 8)) != 0 && !modifiers.contains(&kc) && skip != Some(kc)
    })
}

/// Whether the keyboard can be watched: only on an X11 session. On Wayland an X11 client (through XWayland) sees
/// keys only while an X11 window has the keyboard, so there the talk shortcut is `jarvis --talk` ({"cmd":"toggle"}).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn x11_session(session_type: Option<&str>, wayland_display: Option<&str>, display: Option<&str>) -> bool {
    let wayland = session_type.is_some_and(|s| s.eq_ignore_ascii_case("wayland")) || wayland_display.is_some_and(|s| !s.is_empty());
    !wayland && display.is_some_and(|s| !s.is_empty())
}

#[cfg(target_os = "linux")]
mod imp {
    use super::*;
    use std::sync::OnceLock;
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::ConnectionExt;
    use x11rb::rust_connection::RustConnection;

    struct X {
        conn: RustConnection,
        root: u32,
        modifiers: Vec<u8>,
        min_keycode: u8,
        keysyms_per_keycode: u8,
        keysyms: Vec<u32>,
    }

    impl X {
        fn keycode_for(&self, key: KeyCode) -> Option<u8> {
            let sym = key.x11_keysym();
            let stride = self.keysyms_per_keycode as usize;
            if stride == 0 {
                return None;
            }
            for (i, row) in self.keysyms.chunks_exact(stride).enumerate() {
                if row.contains(&sym) {
                    return Some(self.min_keycode.saturating_add(i as u8));
                }
            }
            None
        }
    }

    // One connection for the helper's life; None on Wayland or when the X server can't be reached.
    fn x() -> Option<&'static X> {
        static X11: OnceLock<Option<X>> = OnceLock::new();
        X11.get_or_init(|| {
            let env = |k: &str| std::env::var(k).ok();
            if !x11_session(env("XDG_SESSION_TYPE").as_deref(), env("WAYLAND_DISPLAY").as_deref(), env("DISPLAY").as_deref()) {
                crate::log("not an X11 session: the talk keys can't be watched (use jarvis --talk)");
                return None;
            }
            let (conn, screen) = x11rb::connect(None).map_err(|e| crate::log(&format!("X11: {e}"))).ok()?;
            let setup = conn.setup();
            let root = setup.roots.get(screen)?.root;
            let min_keycode = setup.min_keycode;
            let count = setup.max_keycode.saturating_sub(min_keycode).saturating_add(1);
            let modifiers = conn.get_modifier_mapping().ok()?.reply().ok()?.keycodes;
            let kmap = conn.get_keyboard_mapping(min_keycode, count).ok()?.reply().ok()?;
            Some(X {
                conn,
                root,
                modifiers,
                min_keycode,
                keysyms_per_keycode: kmap.keysyms_per_keycode,
                keysyms: kmap.keysyms,
            })
        })
        .as_ref()
    }

    pub fn held() -> Held {
        // The pointer query carries the modifier state, whichever window has the keyboard.
        let mask = x().and_then(|x| x.conn.query_pointer(x.root).ok()?.reply().ok()).map_or(0, |r| u16::from(r.mask));
        Held { mods: mods_from_x11(mask), altgr: false }
    }

    pub fn key_down(key: KeyCode) -> bool {
        let Some(x) = x() else { return false };
        let Some(kc) = x.keycode_for(key) else { return false };
        let Some(r) = x.conn.query_keymap().ok().and_then(|c| c.reply().ok()) else { return false };
        let idx = kc as usize;
        r.keys.get(idx / 8).is_some_and(|b| b & (1 << (idx % 8)) != 0)
    }

    pub fn other_key_down_except(skip: Option<KeyCode>) -> bool {
        let Some(x) = x() else { return false };
        let skip_kc = skip.and_then(|k| x.keycode_for(k));
        x.conn.query_keymap().ok().and_then(|c| c.reply().ok()).is_some_and(|r| other_key(&r.keys, &x.modifiers, skip_kc))
    }

    pub fn other_key_down() -> bool {
        other_key_down_except(None)
    }

    /// No privacy switch to read: PipeWire and PulseAudio hand the microphone to desktop apps.
    pub fn mic_allowed() -> bool {
        true
    }
}

// Elsewhere there's no hotkey (only {"cmd":"listen"} starts a take) and no privacy switch to read.
#[cfg(not(any(windows, target_os = "linux")))]
mod imp {
    use super::*;
    pub fn held() -> Held {
        Held { mods: 0, altgr: false }
    }
    pub fn key_down(_key: KeyCode) -> bool {
        false
    }
    pub fn other_key_down_except(_skip: Option<KeyCode>) -> bool {
        false
    }
    pub fn other_key_down() -> bool {
        false
    }
    pub fn mic_allowed() -> bool {
        true
    }
}

pub use imp::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chords_need_two_different_known_modifiers() {
        let m = |a: &[&str]| mask(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(m(&["control", "option"]), Some(CONTROL | OPTION));
        assert_eq!(m(&["Ctrl", "shift"]), Some(CONTROL | SHIFT));
        assert_eq!(m(&["command", "option"]), Some(COMMAND | OPTION));
        assert_eq!(m(&["control", "control"]), None);
        assert_eq!(m(&["control"]), None);
        assert_eq!(m(&["control", "option", "shift"]), None);
        assert_eq!(m(&["control", "hyper"]), None);
    }

    #[test]
    fn x11_modifier_state_maps_to_chord_bits() {
        assert_eq!(mods_from_x11(0x04 | 0x08), CONTROL | OPTION);
        assert_eq!(mods_from_x11(0x01 | 0x40), SHIFT | COMMAND);
        // Caps Lock (2), Num Lock (16) and AltGr (128) never count.
        assert_eq!(mods_from_x11(0x02 | 0x10 | 0x80), 0);
        assert_eq!(mods_from_x11(0x04 | 0x10), CONTROL);
    }

    #[test]
    fn a_held_key_that_is_not_a_modifier_counts() {
        let mut map = [0u8; 32];
        let modifiers = [37u8, 64, 0, 0, 50, 133];
        assert!(!other_key(&map, &modifiers, None));
        map[37 / 8] |= 1 << (37 % 8); // Control_L
        map[64 / 8] |= 1 << (64 % 8); // Alt_L
        assert!(!other_key(&map, &modifiers, None), "only the chord's own keys are down");
        map[39 / 8] |= 1 << (39 % 8); // S
        assert!(other_key(&map, &modifiers, None));
        assert!(!other_key(&map, &modifiers, Some(39)), "the active talk hotkey's own key is ignored");
    }

    #[test]
    fn custom_talk_hotkeys_parse_cleanly() {
        assert_eq!(parse_hotkey("Control+Alt+Space"), Some(Trigger::Hotkey { mods: CONTROL | OPTION, key: KeyCode::Space }));
        assert_eq!(parse_hotkey("Alt+KeyJ"), Some(Trigger::Hotkey { mods: OPTION, key: KeyCode::KeyJ }));
        assert_eq!(parse_hotkey("F8"), Some(Trigger::Hotkey { mods: 0, key: KeyCode::F8 }));
        assert_eq!(parse_hotkey("Shift+KeyA"), None, "Shift-only key is rejected");
        assert_eq!(parse_hotkey("KeyA"), None, "bare letter key is rejected");
        assert_eq!(parse_hotkey("Control+Unknown"), None);
    }

    #[test]
    fn keys_are_only_watched_on_x11_sessions() {
        assert!(x11_session(Some("x11"), None, Some(":0")));
        assert!(x11_session(None, None, Some(":99")), "Xvfb sets no session type");
        assert!(!x11_session(Some("wayland"), Some("wayland-0"), Some(":0")), "XWayland's DISPLAY doesn't make it X11");
        assert!(!x11_session(None, Some("wayland-0"), Some(":0")));
        assert!(!x11_session(Some("Wayland"), None, Some(":0")));
        assert!(!x11_session(Some("tty"), None, None));
        assert!(!x11_session(Some("x11"), Some(""), Some("")));
    }
}
