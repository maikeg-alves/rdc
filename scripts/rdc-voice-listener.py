from __future__ import annotations

import argparse
import array
import json
import math
import os
import queue
import re
import signal
import sys
import tempfile
import time
import wave
from collections import deque
from pathlib import Path
from typing import Any

import sounddevice as sd
from faster_whisper import WhisperModel


def emit(event_type: str, **payload: Any) -> None:
    print(json.dumps({"type": event_type, **payload}, ensure_ascii=False), flush=True)


def write_status(path: Path, state: str, **payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = {
        "state": state,
        "pid": os.getpid(),
        "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        **payload,
    }
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def rms_pcm16(data: bytes) -> float:
    samples = array.array("h")
    samples.frombytes(data)
    if not samples:
        return 0.0
    return math.sqrt(sum(value * value for value in samples) / len(samples))


def device_score(name: str, rate: float) -> tuple[int, float]:
    lowered = name.lower()
    preferred = any(word in lowered for word in ("microfone", "microphone", "mic", "headset"))
    virtual = any(word in lowered for word in ("stereo", "mixagem", "loopback", "hands-free"))
    return (2 if preferred and not virtual else 1 if not virtual else 0, rate)


def probe_device(index: int, device: dict[str, Any]) -> tuple[int, float, int] | None:
    rate = float(device.get("default_samplerate") or 0)
    max_channels = int(device.get("max_input_channels") or 0)
    if rate < 8000 or max_channels < 1:
        return None
    blocksize = max(256, int(rate * 0.05))
    channel_candidates = [1]
    if max_channels >= 2:
        channel_candidates.append(2)

    for channels in channel_candidates:
        try:
            stream = sd.RawInputStream(
                device=index,
                samplerate=rate,
                channels=channels,
                dtype="int16",
                blocksize=blocksize,
            )
            stream.close()
            return index, rate, channels
        except Exception:
            continue
    return None


def choose_device(requested: str | None) -> tuple[int, dict[str, Any], float, int]:
    devices = list(sd.query_devices())
    candidates: list[int] = []

    if requested:
        requested_text = requested.strip()
        if requested_text.lstrip("-").isdigit():
            candidates.append(int(requested_text))
        else:
            lowered = requested_text.lower()
            candidates.extend(
                index
                for index, device in enumerate(devices)
                if lowered in str(device.get("name", "")).lower()
            )
    else:
        default_input = sd.default.device[0] if isinstance(sd.default.device, (list, tuple)) else -1
        if isinstance(default_input, int) and default_input >= 0:
            candidates.append(default_input)
        ranked = sorted(
            (
                (device_score(str(device.get("name", "")), float(device.get("default_samplerate") or 0)), index)
                for index, device in enumerate(devices)
                if int(device.get("max_input_channels") or 0) > 0
            ),
            reverse=True,
        )
        candidates.extend(index for _score, index in ranked)

    seen: set[int] = set()
    for index in candidates:
        if index in seen or index < 0 or index >= len(devices):
            continue
        seen.add(index)
        device = devices[index]
        probed = probe_device(index, device)
        if probed:
            _index, rate, channels = probed
            return index, device, rate, channels

    raise RuntimeError(
        "Nenhum dispositivo de entrada de áudio pôde ser aberto nesta sessão. "
        "Execute o RDC em um terminal interativo e tente /voice on novamente."
    )


def list_devices() -> None:
    for index, device in enumerate(sd.query_devices()):
        if int(device.get("max_input_channels") or 0) < 1:
            continue
        print(
            json.dumps(
                {
                    "index": index,
                    "name": device.get("name"),
                    "inputChannels": device.get("max_input_channels"),
                    "sampleRate": device.get("default_samplerate"),
                },
                ensure_ascii=False,
            )
        )


def extract_command(text: str, wake_word: str) -> str | None:
    cleaned = " ".join(text.strip().split())
    if not cleaned:
        return None
    wake = wake_word.strip()
    if not wake:
        return cleaned

    pattern = re.compile(
        rf"^\s*(?:(?:ei|hey)\s+)?{re.escape(wake)}\b[\s,.:;\-]*(.*)$",
        re.IGNORECASE,
    )
    match = pattern.match(cleaned)
    if not match:
        return None
    command = match.group(1).strip()
    return command or None


def write_wav(path: Path, frames: list[bytes], sample_rate: int, channels: int) -> None:
    with wave.open(str(path), "wb") as wav_file:
        wav_file.setnchannels(channels)
        wav_file.setsampwidth(2)
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(b"".join(frames))


def transcribe(model: WhisperModel, audio_path: Path, language: str) -> str:
    segments, _info = model.transcribe(
        str(audio_path),
        language=language or None,
        beam_size=1,
        vad_filter=True,
        condition_on_previous_text=False,
        initial_prompt="Comandos de voz em português para controlar o computador com o RDC.",
    )
    return " ".join(segment.text.strip() for segment in segments if segment.text.strip()).strip()


def main() -> int:
    parser = argparse.ArgumentParser(description="RDC interactive voice listener")
    parser.add_argument("--status-file", required=True)
    parser.add_argument("--wake-word", default="rdc")
    parser.add_argument("--model", default="small")
    parser.add_argument("--language", default="pt")
    parser.add_argument("--device")
    parser.add_argument("--threshold", type=float, default=0.0)
    parser.add_argument("--silence-ms", type=int, default=850)
    parser.add_argument("--min-speech-ms", type=int, default=350)
    parser.add_argument("--max-speech-ms", type=int, default=12000)
    parser.add_argument("--list-devices", action="store_true")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--ptt", action="store_true")
    args = parser.parse_args()

    if args.list_devices:
        list_devices()
        return 0

    status_file = Path(args.status_file)
    running = True

    def stop_handler(_signum, _frame):
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, stop_handler)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, stop_handler)

    try:
        index, device, sample_rate_float, channels = choose_device(args.device)
        sample_rate = int(sample_rate_float)
        device_name = str(device.get("name", f"device-{index}"))
        blocksize = max(256, int(sample_rate * 0.05))
        frame_ms = blocksize / sample_rate * 1000.0
        audio_queue: queue.Queue[bytes] = queue.Queue(maxsize=128)

        def callback(indata, _frames, _time_info, status):
            if status:
                emit("audio_warning", message=str(status))
            try:
                audio_queue.put_nowait(bytes(indata))
            except queue.Full:
                try:
                    audio_queue.get_nowait()
                    audio_queue.put_nowait(bytes(indata))
                except queue.Empty:
                    pass

        write_status(
            status_file,
            "loading_model",
            wakeWord=args.wake_word,
            model=args.model,
            language=args.language,
            device=index,
            deviceName=device_name,
            sampleRate=sample_rate,
            channels=channels,
        )
        emit("loading_model", model=args.model, device=index, deviceName=device_name, channels=channels)

        model = WhisperModel(args.model, device="cpu", compute_type="int8")

        if args.ptt:
            import ctypes
            if sys.platform != 'win32':
                raise RuntimeError('Push-to-talk requires Windows')
            key = os.environ.get('RDC_VOICE_PTT_KEY', 'F8').upper()
            if not re.fullmatch(r'F(?:[1-9]|1[0-2])', key):
                raise ValueError('RDC_VOICE_PTT_KEY must be F1 through F12')
            key_down = lambda: bool(ctypes.windll.user32.GetAsyncKeyState(0x70 + int(key[1:]) - 1) & 0x8000)
            emit('ready', wakeWord=key, model=args.model, deviceName=device_name)
            while running:
                write_status(status_file, 'ptt_ready', key=key)
                emit('ptt_ready', key=key)
                while running and key_down():
                    time.sleep(0.025)
                while running and not key_down():
                    time.sleep(0.025)
                if not running:
                    break
                frames = []
                while not audio_queue.empty():
                    audio_queue.get_nowait()
                deadline = time.monotonic() + args.max_speech_ms / 1000
                write_status(status_file, 'recording', key=key)
                emit('recording', key=key)
                with sd.RawInputStream(device=index, samplerate=sample_rate, channels=channels, dtype='int16', blocksize=blocksize, callback=callback):
                    while running and key_down() and time.monotonic() < deadline:
                        try:
                            frames.append(audio_queue.get(timeout=0.05))
                        except queue.Empty:
                            pass
                if not running or len(frames) * frame_ms < args.min_speech_ms:
                    continue
                write_status(status_file, 'transcribing', key=key)
                emit('transcribing', key=key)
                with tempfile.TemporaryDirectory(prefix='rdc-ptt-') as directory:
                    audio_path = Path(directory) / 'capture.wav'
                    write_wav(audio_path, frames, sample_rate, channels)
                    command = extract_command(transcribe(model, audio_path, args.language), '')
                    if running and command:
                        emit('command', text=command)
            write_status(status_file, 'stopped')
            emit('stopped')
            return 0

        stream = sd.RawInputStream(
            device=index,
            samplerate=sample_rate,
            channels=channels,
            dtype="int16",
            blocksize=blocksize,
            callback=callback,
        )
        stream.start()

        write_status(
            status_file,
            "calibrating",
            wakeWord=args.wake_word,
            model=args.model,
            language=args.language,
            device=index,
            deviceName=device_name,
            sampleRate=sample_rate,
            channels=channels,
        )

        calibration_values: list[float] = []
        calibration_until = time.monotonic() + 0.8
        while running and time.monotonic() < calibration_until:
            try:
                calibration_values.append(rms_pcm16(audio_queue.get(timeout=0.2)))
            except queue.Empty:
                pass

        baseline = (
            sorted(calibration_values)[max(0, int(len(calibration_values) * 0.65) - 1)]
            if calibration_values
            else 0.0
        )
        threshold = args.threshold if args.threshold > 0 else max(250.0, baseline * 3.2)

        write_status(
            status_file,
            "listening",
            wakeWord=args.wake_word,
            model=args.model,
            language=args.language,
            device=index,
            deviceName=device_name,
            sampleRate=sample_rate,
            threshold=round(threshold, 1),
        )
        emit(
            "ready",
            wakeWord=args.wake_word,
            model=args.model,
            device=index,
            deviceName=device_name,
            sampleRate=sample_rate,
            threshold=round(threshold, 1),
        )

        pre_roll: deque[bytes] = deque(maxlen=max(2, int(300 / frame_ms)))
        speech: list[bytes] = []
        silence_ms = 0.0

        capture_deadline = time.monotonic() + 20 if args.once else float('inf')
        while running and time.monotonic() < capture_deadline:
            try:
                frame = audio_queue.get(timeout=0.25)
            except queue.Empty:
                continue

            level = rms_pcm16(frame)
            speaking = level >= threshold

            if not speech:
                pre_roll.append(frame)
                if speaking:
                    speech = list(pre_roll)
                    silence_ms = 0.0
                continue

            speech.append(frame)
            if speaking:
                silence_ms = 0.0
            else:
                silence_ms += frame_ms

            duration_ms = len(speech) * frame_ms
            finished = silence_ms >= args.silence_ms or duration_ms >= args.max_speech_ms
            if not finished:
                continue

            utterance = speech
            speech = []
            pre_roll.clear()
            silence_ms = 0.0

            if duration_ms < args.min_speech_ms:
                continue

            if args.once:
                stream.stop()
            temp_path: Path | None = None
            try:
                with tempfile.NamedTemporaryFile(
                    prefix="rdc-voice-",
                    suffix=".wav",
                    delete=False,
                ) as temp_file:
                    temp_path = Path(temp_file.name)
                write_wav(temp_path, utterance, sample_rate, channels)

                write_status(
                    status_file,
                    "transcribing",
                    wakeWord=args.wake_word,
                    model=args.model,
                    device=index,
                    deviceName=device_name,
                    sampleRate=sample_rate,
                    threshold=round(threshold, 1),
                )
                text = transcribe(model, temp_path, args.language)
                command = extract_command(text, "" if args.once else args.wake_word)
                if command:
                    emit("command", text=command)
                    write_status(
                        status_file,
                        "listening",
                        wakeWord=args.wake_word,
                        model=args.model,
                        device=index,
                        deviceName=device_name,
                        sampleRate=sample_rate,
                        threshold=round(threshold, 1),
                        lastCommandAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    )
                elif text:
                    emit("ignored", reason="wake_word")
                    write_status(
                        status_file,
                        "listening",
                        wakeWord=args.wake_word,
                        model=args.model,
                        device=index,
                        deviceName=device_name,
                        sampleRate=sample_rate,
                        threshold=round(threshold, 1),
                    )
            except Exception as exc:
                emit("error", message=str(exc))
                write_status(
                    status_file,
                    "error",
                    error=str(exc),
                    wakeWord=args.wake_word,
                    model=args.model,
                    device=index,
                    deviceName=device_name,
                    sampleRate=sample_rate,
                )
                time.sleep(0.5)
            finally:
                if temp_path:
                    try:
                        temp_path.unlink(missing_ok=True)
                    except OSError:
                        pass
                while True:
                    try:
                        audio_queue.get_nowait()
                    except queue.Empty:
                        break

            if args.once:
                break

        if stream.active:
            stream.stop()
        stream.close()
        write_status(status_file, "stopped", wakeWord=args.wake_word, model=args.model)
        emit("stopped")
        return 0
    except KeyboardInterrupt:
        write_status(status_file, "stopped", wakeWord=args.wake_word, model=args.model)
        return 0
    except Exception as exc:
        write_status(status_file, "error", error=str(exc), wakeWord=args.wake_word, model=args.model)
        emit("fatal", message=str(exc))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
