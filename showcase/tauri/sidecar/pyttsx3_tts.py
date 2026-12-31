"""Offline speech for Jarvis (pyttsx3.mjs): the text on stdin is made with pyttsx3 into the WAV file named by the first
argument, and printed as JSON: {"rate", "pcm"}, 16-bit mono PCM in base64. Jarvis removes the file."""

import base64
import json
import re
import struct
import sys
import wave

import pyttsx3

# Voices that suit Jarvis, best first, as whole words in a voice's name, id or languages; else the system's first.
PREFERRED = ("george", "daniel", "ryan", "arthur", "oliver", "david", "mark", "en-gb", "english (united kingdom)", "male")
WORDS_PER_MINUTE = 180


def pick_voice(voices):
    for want in PREFERRED:
        for v in voices:
            about = f"{v.name} {v.id} {' '.join(map(str, getattr(v, 'languages', None) or []))}".lower()
            if re.search(rf"(?<![a-z]){re.escape(want)}(?![a-z])", about):
                return v
    return voices[0] if voices else None


def mono16(path):
    with wave.open(path, "rb") as f:
        channels, width, rate, frames = f.getnchannels(), f.getsampwidth(), f.getframerate(), f.readframes(f.getnframes())
    if width == 1:
        samples = [(b - 128) << 8 for b in frames]
    elif width == 2:
        samples = struct.unpack(f"<{len(frames) // 2}h", frames[: len(frames) // 2 * 2])
    else:
        raise ValueError(f"unsupported sample width: {width}")
    if channels > 1:
        samples = [sum(samples[i : i + channels]) // channels for i in range(0, len(samples) - channels + 1, channels)]
    return rate, struct.pack(f"<{len(samples)}h", *samples)


def main():
    text, path = sys.stdin.read(), sys.argv[1]
    engine = pyttsx3.init()  # the system's own voices: SAPI5 on Windows, eSpeak on Linux
    voice = pick_voice(engine.getProperty("voices") or [])
    if voice is not None:
        engine.setProperty("voice", voice.id)
    engine.setProperty("rate", WORDS_PER_MINUTE)
    engine.save_to_file(text, path)
    engine.runAndWait()
    rate, pcm = mono16(path)
    print(json.dumps({"rate": rate, "pcm": base64.b64encode(pcm).decode("ascii")}))


if __name__ == "__main__":
    main()
