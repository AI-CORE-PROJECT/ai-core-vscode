"""Local microphone capture and streaming transcription for the chat composer."""
import os
import queue
import sys
import threading
from pathlib import Path

root = Path(sys.argv[1])
sys.path.insert(0, str(root / "lib"))
os.environ["HF_HOME"] = str(root / "hf")
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
install = sys.argv[2] == "prepare"
if not install:
    os.environ["HF_HUB_OFFLINE"] = "1"

import numpy as np


def emit(kind, text=""):
    print(kind, text, sep=" " if text else "", flush=True)


def capture(chunks, stop, device):
    import soundcard as sc
    if device:
        endpoint = device.split("\\")[-1].lower()
        mic = next(m for m in sc.all_microphones() if m.id.lower() == endpoint)
    else:
        mic = sc.default_microphone()
    with mic.recorder(samplerate=48000) as recorder:
        while not stop.is_set():
            # WASAPI mono capture can be unreliable. Mix all channels before decimation.
            audio = recorder.record(numframes=4800)
            chunks.put_nowait(audio.reshape(1600, -1).mean(axis=1))


def stream(model, chunks, language):
    frames = []
    quiet = 0
    last_partial = 0
    while True:
        frame = chunks.get()
        if frame is not None:
            speech = np.sqrt(np.mean(frame ** 2)) >= 0.003
            if not frames and not speech:
                continue
            frames.append(frame)
            quiet = 0 if speech else quiet + 1
        final = frame is None or quiet >= 7 or len(frames) >= 180
        if frames and (final or (len(frames) - last_partial >= 10 and chunks.empty())):
            segments, _ = model.transcribe(
                np.concatenate(frames), language=language, beam_size=3 if final else 1,
                vad_filter=True, vad_parameters={"min_silence_duration_ms": 500},
                condition_on_previous_text=False)
            text = " ".join("".join(s.text for s in segments).split())
            if text:
                emit("phrase" if final else "partial", text)
            elif final:
                emit("rejected")
            last_partial = len(frames)
            if final:
                frames.clear()
                last_partial = 0
        if frame is None:
            return


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    chunks = queue.Queue(maxsize=600)
    stop = threading.Event()
    errors = []

    def record():
        try:
            capture(chunks, stop, os.environ.get("AI_CORE_MIC"))
        except Exception as exc:
            errors.append(exc)
        finally:
            chunks.put(None)

    def wait_stop():
        sys.stdin.buffer.readline()
        stop.set()

    if not install:
        threading.Thread(target=wait_stop, daemon=True).start()
        threading.Thread(target=record, daemon=True).start()
    from faster_whisper import WhisperModel
    model = WhisperModel(sys.argv[3], device="cpu", compute_type="int8",
                         download_root=str(root / "models"), local_files_only=not install)
    if not install:
        stream(model, chunks, None if sys.argv[4] == "auto" else sys.argv[4])
        if errors:
            raise errors[0]
    emit("finished")


if __name__ == "__main__":
    main()
