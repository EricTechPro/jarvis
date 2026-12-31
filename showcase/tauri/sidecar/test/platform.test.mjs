// What the model is told about each system, and which features each one gets. Run: npm test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { canCircle, canLive, canSnap, micSettingsUrl, hasHands, hasHotkeys, hasVoice, hasWakeWord, linuxSession, micTrouble, needsVoiceModel, oldCpu, platformLine, highlightChord, samePair, seesPointer, writeChord, writeChords, defaultKeys, hotkeySlot, normalizeShortcut, shortcutClash, talkChord, validShortcut } from '../platform.mjs';

const win = platformLine('win32', { arch: 'x64', release: '10.0.22631' });
assert.match(win, /^Platform: Windows 11 on x64\./);
assert.match(win, /Ctrl, not Cmd/, 'Windows keys, not Mac ones');
assert.match(win, /Ctrl\+End and Ctrl\+Home/);
assert.match(win, /cmd\.exe/, 'commands run in cmd, not a Unix shell');
assert.ok(!/Cmd\+Down|BSD/.test(win), 'none of the Mac advice');
assert.match(platformLine('win32', { release: '10.0.19045' }), /^Platform: Windows 10 /);
const mac = platformLine('darwin', { macVersion: '15.1', arch: 'arm64' });
assert.match(mac, /^Platform: macOS 15\.1 on Apple silicon\. Use Mac keys: Cmd, not Ctrl/);
assert.equal(platformLine('freebsd'), 'Platform: freebsd.');

// Linux: PC keys and GNU tools, and on Wayland what the app can't see there.
const x11 = platformLine('linux', { arch: 'x64', session: 'x11', desktop: 'XFCE', distro: 'Linux Mint 22' });
assert.match(x11, /^Platform: Linux \(Linux Mint 22\) on x64, the XFCE desktop on X11\./);
assert.match(x11, /Ctrl, not Cmd/);
assert.match(x11, /Ctrl\+End and Ctrl\+Home/);
assert.match(x11, /bash with the GNU tools/);
assert.ok(!/Cmd\+Down|BSD|cmd\.exe|Wayland/.test(x11), 'none of the Mac or Windows advice, and no Wayland limits on X11');
const wl = platformLine('linux', { arch: 'arm64', session: 'wayland', desktop: 'ubuntu:GNOME', distro: 'Ubuntu 26.04 LTS' });
assert.match(wl, /^Platform: Linux \(Ubuntu 26\.04 LTS\) on Arm, the GNOME desktop on Wayland\./, 'the desktop is the last part of XDG_CURRENT_DESKTOP');
assert.match(wl, /never waits for a click or hover/, 'Wayland: no waiting on what it cannot see');
assert.match(platformLine('linux', {}), /^Platform: Linux on x64, a desktop on Wayland\./, 'not told the session: the careful answer');

// The session: what the app says, else the same signs it reads.
assert.equal(linuxSession({ JARVIS_SESSION: 'x11', WAYLAND_DISPLAY: 'wayland-0' }), 'x11', 'the app knows best');
assert.equal(linuxSession({ JARVIS_SESSION: 'wayland' }), 'wayland');
assert.equal(linuxSession({ XDG_SESSION_TYPE: 'wayland' }), 'wayland');
assert.equal(linuxSession({ WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }), 'wayland');
assert.equal(linuxSession({ XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }), 'x11');
assert.equal(linuxSession({ JARVIS_SESSION: 'nonsense' }), 'x11');

// The pointer over other apps and global shortcuts: everywhere but Wayland.
assert.ok(seesPointer('darwin') && seesPointer('win32') && seesPointer('linux', 'x11') && !seesPointer('linux', 'wayland') && !seesPointer('linux', ''));
assert.ok(hasHotkeys('darwin') && hasHotkeys('win32') && hasHotkeys('linux', 'x11') && !hasHotkeys('linux', 'wayland'));
// Voice: Linux has it, with the same downloaded model as Windows.
assert.ok(hasVoice('darwin') && hasVoice('win32') && hasVoice('linux') && !hasVoice('freebsd'));
assert.ok(!needsVoiceModel('darwin') && needsVoiceModel('win32') && needsVoiceModel('linux'));
// The wake word (#97): Apple's speech on macOS, the Parakeet helper on Windows and Linux.
assert.ok(hasWakeWord('darwin') && hasWakeWord('win32') && hasWakeWord('linux') && !hasWakeWord('freebsd'));
// No hands helper on Linux yet: nothing reads or works other apps, no area snap, no circling.
assert.ok(!hasHands('linux', '') && !canSnap('linux', '') && !canCircle('linux'));

// Live calls: the Mac and Windows helpers stream the call's mic; Linux stays on Classic (#74).
assert.deepEqual(['darwin', 'win32', 'linux', 'freebsd'].map(canLive), [true, true, false, false]);
assert.equal(micSettingsUrl('win32'), 'ms-settings:privacy-microphone');
assert.equal(micSettingsUrl('darwin'), 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
assert.equal(micSettingsUrl('linux'), null);

// A processor the voice helper would crash on: only when the shell says so (#68).
assert.match(oldCpu({ JARVIS_OLD_CPU: '1' }), /AVX2/);
for (const v of [undefined, '', '0']) assert.equal(oldCpu({ JARVIS_OLD_CPU: v }), null);

// Ask About an Area needs the helper's area selection: macOS, and Windows with the helper there.
assert.ok(canSnap('darwin', '') && canSnap('win32', 'C:\\Jarvis\\jarvis-hands.exe'));
assert.ok(!canSnap('win32', '') && !canSnap('linux', '/x/jarvis-hands'));
assert.ok(hasHands('darwin', '') && hasHands('win32', 'x') && !hasHands('win32', ''));
assert.ok(canCircle('darwin') && canCircle('win32') && !canCircle('linux'));

// With the helper there, its tools are offered on any system (Windows has one now).
const tools = new URL('../tools.mjs', import.meta.url).href;
const names = execFileSync(process.execPath, ['--input-type=module', '-e', `
  const { createTools } = await import(${JSON.stringify(tools)});
  const noop = async () => {};
  const { tools } = createTools({ allowActions: () => false, ui: () => {}, ask: noop, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '', userName: 'T' });
  console.log(tools.map((t) => t.name).join(','));`], { env: { ...process.env, JARVIS_HANDS: 'fake-hands.mjs' }, encoding: 'utf8' }).trim().split(',');
for (const n of ['list_windows', 'read_window', 'act_in_app']) assert.ok(names.includes(n), `${n} is offered with the helper`);
// The microphone: each reason the voice helper gives gets its own advice, not "I can't find a microphone".
assert.match(micTrouble('darwin'), /^I can't find a microphone\. Plug one in and try again\.$/, 'the Mac helper sends no reason');
assert.match(micTrouble('win32', 'missing'), /input picked in Settings > System > Sound > Input/, 'a plugged-in mic that isn\'t the default');
assert.match(micTrouble('linux', 'missing'), /input picked in your sound settings/);
assert.match(micTrouble('win32', 'busy'), /exclusive control/);
assert.ok(!/exclusive control/.test(micTrouble('linux', 'busy')), 'a Windows-only setting');
assert.match(micTrouble('win32', 'blocked'), /Let desktop apps access your microphone/);
assert.match(micTrouble('win32', 'blocked'), /antivirus or work settings/, 'when the switches are already on');
assert.ok(!/Windows/.test(micTrouble('linux', 'blocked')));
assert.match(micTrouble('win32', 'lost'), /Bluetooth/);
assert.match(micTrouble('win32', 'failed', 'unsupported sample format I48'), /\(unsupported sample format I48\)/);
assert.ok(micTrouble('win32', 'failed', 'x'.repeat(500)).length < 300, 'the system\'s words are cut short');
for (const r of ['busy', 'blocked', 'lost', 'failed']) assert.ok(!/can't find a microphone/.test(micTrouble('win32', r)), `${r} isn't reported as a missing mic`);

// The type-to-ask shortcut: a tap of two modifier keys (or a shortcut with a key), never the pair that talks.
const TALK = ['control', 'option'];
assert.deepEqual(writeChord('darwin', TALK, undefined), ['option', 'command'], 'the Mac default, also for a config from before the shortcut');
assert.deepEqual(writeChord('win32', TALK, undefined), ['control', 'shift'], 'the PC default');
assert.deepEqual(writeChord('linux', TALK, undefined), ['control', 'shift']);
assert.deepEqual(writeChord('darwin', TALK, ['shift', 'control']), ['control', 'shift'], 'a saved pair, in whichever order it was written');
assert.deepEqual(writeChord('darwin', ['command', 'option'], undefined), ['control', 'command'], 'talk already has the default: the next one');
assert.deepEqual(writeChord('darwin', TALK, ['option', 'control']), ['option', 'command'], 'saved the same as talk: never both on one pair');
assert.deepEqual(writeChord('win32', ['control', 'shift'], ['control', 'shift']), ['control', 'option'], 'on a PC too, where there are only two');
for (const bad of ['option+command', ['option'], ['option', 'option'], ['command', 'shift'], ['control', 'hyper'], 7, null, {}]) {
  assert.deepEqual(writeChord('darwin', TALK, bad), ['option', 'command'], `a bad saved value (${JSON.stringify(bad)}) falls back to the default`);
}
assert.deepEqual(writeChord('win32', TALK, ['option', 'command']), ['control', 'shift'], 'a Mac pair saved on a PC (no Win key there)');
for (const p of ['darwin', 'win32', 'linux']) {
  for (const c of writeChords(p)) assert.ok(c.length === 2 && new Set(c).size === 2 && c.every((m) => ['control', 'option', 'shift', 'command'].includes(m)), `${p}: ${c} is two different modifiers`);
  for (const talk of writeChords(p)) assert.ok(!samePair(writeChord(p, talk, talk), talk), `${p}: never the talk pair (${talk})`);
}
assert.ok(!writeChords('win32').some((c) => c.includes('command')) && !writeChords('linux').some((c) => samePair(c, ['option', 'shift'])), 'no Win key and no Alt+Shift on a PC');
assert.ok(samePair(['a', 'b'], ['b', 'a']) && !samePair(['a', 'b'], ['a', 'c']) && !samePair(['a', 'a'], ['a', 'b']) && !samePair(null, ['a', 'b']));

// Shortcuts with a key. A fresh install on Windows gets Ctrl+Shift: Ctrl+Alt is AltGr on many keyboards.
assert.deepEqual(defaultKeys('win32'), { talk: TALK, summon: 'Control+Shift+KeyS', snap: 'Control+Shift+KeyA', list: 'Control+Shift+KeyL' });
assert.deepEqual(defaultKeys('linux'), { talk: TALK, summon: 'Control+Alt+KeyS', snap: 'Control+Alt+KeyA', list: 'Control+Alt+KeyL' });
assert.deepEqual(defaultKeys('darwin').highlight, ['control', 'command']);
assert.deepEqual(writeChord('win32', TALK, undefined), ['control', 'shift'], 'type-to-ask is still a tap of Ctrl+Shift there');
assert.equal(normalizeShortcut('alt+ctrl+a'), 'Control+Alt+KeyA');
assert.equal(normalizeShortcut('Shift+Alt+Space'), 'Alt+Shift+Space');
for (const ok of ['F8', 'F9', 'F10', 'Alt+KeyJ', 'Control+Space', 'Command+Period', 'Control+Shift+Backquote', 'Control+F12']) assert.ok(validShortcut(ok), `${ok} is valid`);
for (const bad of ['KeyA', 'Shift+KeyA', 'F1', 'F7', 'F11', 'F12', 'Control+F13', 'Shift+F8', '', 'Control+', null, 7, ['control']]) assert.ok(!validShortcut(bad), `${bad} is rejected`);

// What people already saved stays exactly that.
for (const p of ['darwin', 'win32', 'linux']) {
  for (const pair of [['option', 'control'], ['shift', 'command'], ['option', 'shift']]) assert.deepEqual(talkChord(p, pair), pair, `${p}: a saved talk pair, on offer or not`);
  for (const bad of [undefined, null, [], ['control'], ['control', 'control'], ['control', 'hyper'], 'nope']) assert.deepEqual(talkChord(p, bad), TALK, `${p}: ${bad} is the default`);
  for (const kept of ['Control+Alt+KeyS', 'Control+Shift+KeyS', 'Command+KeyJ', 'Alt+Space', 'Control+Alt+ArrowUp', 'Control+F13', 'Command+Enter']) assert.equal(hotkeySlot(kept, 'X'), kept, `${p}: ${kept} is kept`);
}
assert.deepEqual(writeChord('win32', TALK, ['shift', 'control']), ['control', 'shift'], 'in any order');
assert.deepEqual(writeChord('win32', ['shift', 'control'], undefined), TALK, 'a talk pair on its default moves it');
assert.equal(talkChord('win32', 'off'), null);
assert.equal(talkChord('win32', 'F8'), 'F8');
assert.equal(writeChord('win32', TALK, 'F9'), 'F9');
assert.equal(writeChord('win32', 'F8', 'off'), null);
assert.equal(hotkeySlot('off', 'X'), null);
for (const bad of [undefined, null, 'bad', 'Shift+KeyA', 'KeyA', 5]) assert.equal(hotkeySlot(bad, 'X'), 'X');

// Shortcuts that clash with AltGr warn; ones the system keeps are refused.
const level = (p, a) => shortcutClash(p, a)?.level ?? null;
for (const a of ['Control+Alt+KeyS', 'Control+Alt+KeyQ', 'Control+Alt+Shift+Digit2']) assert.equal(level('win32', a), 'warn', `win32 ${a}: AltGr`);
assert.equal(level('win32', 'Control+Alt+F9'), null, 'AltGr types nothing with a function key');
for (const a of ['Command+KeyL', 'Control+Command+KeyS', 'Alt+F4', 'Alt+Space', 'Control+F12', 'Control+KeyC']) assert.equal(level('win32', a), 'block', `win32 ${a}`);
for (const a of ['Command+Space', 'Command+KeyQ', 'Shift+Command+Digit4', 'Control+Space', 'Command+KeyV', 'Control+Command+KeyQ']) assert.equal(level('darwin', a), 'block', `darwin ${a}`);
for (const a of ['Alt+KeyS', 'Alt+Shift+KeyA']) assert.equal(level('darwin', a), 'warn', `darwin ${a} types a character`);
for (const a of ['Control+Alt+F2', 'Alt+F4', 'Control+KeyV']) assert.equal(level('linux', a), 'block', `linux ${a}`);
for (const p of ['darwin', 'win32', 'linux']) for (const w of ['summon', 'snap', 'list']) assert.equal(shortcutClash(p, defaultKeys(p)[w]), null, `${p}: the default ${w} clashes with nothing`);

// The highlight keys (held to circle part of the screen): ⌃⌘ on a Mac, never the talk or type-to-ask pair. A clash
// falls back to ⌥⇧, and when that is taken too there is no highlight. Off the Mac there is none yet.
const CC = ['control', 'command'], OS = ['option', 'shift'];
assert.deepEqual(highlightChord('darwin', TALK, ['option', 'command'], undefined), CC, 'the Mac default: Control+Command');
assert.deepEqual(highlightChord('darwin', TALK, ['command', 'control'], undefined), OS, 'type-to-ask is ⌃⌘: falls back to ⌥⇧');
assert.deepEqual(highlightChord('darwin', ['command', 'control'], ['option', 'command'], undefined), OS, 'talk is ⌃⌘: falls back to ⌥⇧');
assert.equal(highlightChord('darwin', ['option', 'shift'], ['control', 'command'], undefined), null, 'both taken: no highlight');
assert.deepEqual(highlightChord('darwin', TALK, null, undefined), CC, 'type-to-ask off: still ⌃⌘');
assert.deepEqual(highlightChord('darwin', TALK, ['option', 'command'], ['shift', 'option']), OS, 'a saved pair is kept');
assert.deepEqual(highlightChord('darwin', TALK, ['option', 'command'], ['option', 'control']), CC, 'saved as the talk pair: never both');
assert.equal(highlightChord('darwin', TALK, ['option', 'command'], 'off'), null, "saved as 'off'");
for (const bad of ['control+command', ['control'], ['command', 'hyper'], 7, null]) assert.deepEqual(highlightChord('darwin', TALK, ['option', 'command'], bad), CC, `bad saved value ${JSON.stringify(bad)}`);
for (const p of ['win32', 'linux']) assert.equal(highlightChord(p, TALK, ['control', 'shift'], undefined), null, `${p}: no highlight keys yet`);
for (const talk of writeChords('darwin')) for (const write of [...writeChords('darwin'), null]) {
  const h = highlightChord('darwin', talk, write, undefined);
  assert.ok(h === null || (!samePair(h, talk) && !samePair(h, write)), `never talk (${talk}) or type-to-ask (${write})`);
}
console.log('platform tests: passed');

// Regression (#65): the type-to-ask tap can be turned off, and then no pair is taken.
assert.equal(writeChord('darwin', TALK, 'off'), null, "saved as 'off': no pair");
assert.equal(writeChord('win32', TALK, 'off'), null);

// The mic picker's list (#59): only usable entries, cut to size, and what automatic uses.
{
  const { cleanMics } = await import('../platform.mjs');
  const m = cleanMics({ list: [{ id: 'BuiltInMicrophoneDevice', name: 'MacBook Pro Microphone' }, { id: '', name: 'blank' }, { name: 'no id' }, null, { id: 'usb-1' }], default: 'airpods', auto: 'BuiltInMicrophoneDevice' });
  assert.deepEqual(m.list, [{ id: 'BuiltInMicrophoneDevice', name: 'MacBook Pro Microphone' }, { id: 'usb-1', name: 'usb-1' }]);
  assert.equal(m.auto, 'BuiltInMicrophoneDevice', 'automatic: the mic it really uses');
  assert.equal(cleanMics({ list: [], default: 'Mic (Realtek)' }).auto, 'Mic (Realtek)', 'Windows and Linux send only the default');
  assert.equal(cleanMics({ list: Array.from({ length: 60 }, (_, i) => ({ id: `m${i}` })) }).list.length, 40);
  assert.deepEqual(cleanMics(null), { list: [], auto: '' });
}

// The talk pairs the panel's Shortcuts page offers: the setup guide's, the default first, never the Win key on a PC.
{
  const { talkChords } = await import('../platform.mjs');
  assert.deepEqual(talkChords('darwin')[0], ['control', 'option']);
  assert.equal(talkChords('darwin').length, 5);
  for (const p of ['win32', 'linux']) assert.ok(talkChords(p).every((c) => !c.includes('command')), `${p}: no Win/Super key`);
}
