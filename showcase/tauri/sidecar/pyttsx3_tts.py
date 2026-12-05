"""Offline pyttsx3 TTS helper that renders Jarvis-voiced 16-bit mono PCM JSON."""

from __future__ import annotations

import base64
import json
import os
import re
import struct
import sys
import tempfile
import wave

import pyttsx3

PREFERRED_VOICE_KEYWORDS = (
    "george",   # Microsoft George (English - UK, Male)
    "daniel",   # Daniel (English - UK, Male)
    "ryan",     # Microsoft Ryan (English - UK, Male)
    "arthur",   # Arthur (English - UK, Male)
    "oliver",   # Oliver (English - UK, Male)
    "david",    # Microsoft David (English - US, Male)
    "mark",     # Microsoft Mark (English - US, Male)
    "en-gb",
    "english (united kingdom)",
    "male",
)


def clean_text(text: str) -> str:
    """Strip voice cues and markdown so pyttsx3 speaks naturally."""
    cleaned = re.sub(r"\[[^\]]*\]", " ", text)
    cleaned = re.sub(r"```[\s\S]*?```", " Code block omitted. ", cleaned)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)
    cleaned = re.sub(r"[*_~#>]+", "", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def select_voice(voices: list, voice_query: str | None = None):
    """Select an explicit voice or the closest Jarvis-like system voice."""
    if not voices:
        return None

    if voice_query:
        q = voice_query.strip().lower()
        if q not in {"", "jarvis", "default", "charon", "kore"}:
            for voice in voices:
                if q in f"{voice.name} {voice.id}".lower():
                    return voice

    for keyword in PREFERRED_VOICE_KEYWORDS:
        for voice in voices:
            langs = " ".join(str(x) for x in (getattr(voice, "languages", []) or []))
            meta = f"{voice.name} {voice.id} {langs}".lower()
            if keyword in meta:
                return voice

    return voices[0]


def wav_to_mono16_pcm(wav_path: str) -> tuple[int, bytes]:
    """Read a WAV file and return (sample_rate, 16-bit signed little-endian mono PCM)."""
    with wave.open(wav_path, "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        rate = wf.getframerate()
        frames = wf.readframes(wf.getnframes())

    if sampwidth == 1:
        samples = [((b - 128) << 8) for b in frames]
    elif sampwidth == 2:
        count = len(frames) // 2
        samples = list(struct.unpack(f"<{count}h", frames[: count * 2]))
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth}")

    if channels > 1:
        mono = []
        for i in range(0, len(samples) - channels + 1, channels):
            mono.append(sum(samples[i : i + channels]) // channels)
        samples = mono

    return rate, struct.pack(f"<{len(samples)}h", *samples)


def synthesize(text: str, voice_query: str | None = None, rate: int = 180) -> dict:
    """Render text to WAV with pyttsx3 and return {rate, pcm} base64."""
    cleaned = clean_text(text)
    if not cleaned:
        return {"rate": 22050, "pcm": ""}

    active = getattr(pyttsx3, "_activeEngines", None)
    if isinstance(active, dict):
        active.clear()

    try:
        engine = pyttsx3.init("sapi5")
    except Exception:
        engine = pyttsx3.init()

    voices = engine.getProperty("voices") or []
    chosen = select_voice(voices, voice_query)
    if chosen is not None:
        engine.setProperty("voice", chosen.id)
    engine.setProperty("rate", rate)
    engine.setProperty("volume", 1.0)

    fd, wav_path = tempfile.mkstemp(prefix="jarvis_tts_", suffix=".wav")
    os.close(fd)
    try:
        engine.save_to_file(cleaned, wav_path)
        engine.runAndWait()
        sample_rate, pcm = wav_to_mono16_pcm(wav_path)
    finally:
        try:
            engine.stop()
        except Exception:
            pass
        try:
            os.remove(wav_path)
        except OSError:
            pass

    return {"rate": sample_rate, "pcm": base64.b64encode(pcm).decode("ascii")}


def main() -> int:
    text = sys.stdin.read()
    voice_query = sys.argv[1] if len(sys.argv) > 1 else None
    rate = int(sys.argv[2]) if len(sys.argv) > 2 else 180
    result = synthesize(text, voice_query=voice_query, rate=rate)
    sys.stdout.write(json.dumps(result))
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
