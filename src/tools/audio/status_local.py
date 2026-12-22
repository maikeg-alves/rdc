import json
import os
import sys
import importlib.util
from pathlib import Path

def main():
    available = importlib.util.find_spec("faster_whisper") is not None
    cache_root = Path(os.getenv("HF_HUB_CACHE", str(Path.home() / ".cache" / "huggingface" / "hub")))
    models = {}
    for model in ("tiny", "base", "small", "medium", "large-v3"):
        directory = cache_root / f"models--Systran--faster-whisper-{model}"
        snapshots = directory / "snapshots"
        found = bool(snapshots.exists() and any(
            (p / "model.bin").exists() for p in snapshots.iterdir() if p.is_dir()
        ))
        models[model] = {"cached": found, "name": model}
    print(json.dumps({
        "engine": "faster-whisper",
        "python": sys.executable,
        "dependencyReady": available,
        "mode": "local-cpu-int8",
        "modelCache": models,
        "status": "ready" if available else "missing-dependency",
        "note": "Ready validates dependencies only. An inference test is needed to validate transcription."
    }))

if __name__ == "__main__":
    main()
