import argparse
import hashlib
import json
import os
import sys

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", required=True)
    parser.add_argument("--model", default="small", choices=["tiny", "base", "small", "medium", "large-v3"])
    parser.add_argument("--language", default="pt")
    args = parser.parse_args()
    from faster_whisper import WhisperModel
    audio_path = os.path.abspath(args.file)
    if not os.path.isfile(audio_path):
        raise FileNotFoundError(audio_path)
    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    segments, info = model.transcribe(
        audio_path, beam_size=5, language=args.language,
        vad_filter=True, word_timestamps=False,
        condition_on_previous_text=False
    )
    parts = []
    for segment in segments:
        parts.append({
            "start": round(segment.start, 2),
            "end": round(segment.end, 2),
            "text": segment.text.strip(),
            "avgLogprob": round(segment.avg_logprob, 3),
            "noSpeechProb": round(segment.no_speech_prob, 3)
        })
    h = hashlib.sha256()
    with open(audio_path, "rb") as f:
        for block in iter(lambda: f.read(1048576), b""):
            h.update(block)
    output = {
        "engine": "faster-whisper", "model": args.model,
        "language": info.language, "languageProbability": info.language_probability,
        "audioSha256": h.hexdigest(),
        "text": " ".join(s["text"] for s in parts).strip(),
        "segments": parts, "verified": False,
        "notice": "Transcrição automática não verificada. Confirme nomes, números e comandos sensíveis antes de agir."
    }
    print(json.dumps(output, ensure_ascii=False))

if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
