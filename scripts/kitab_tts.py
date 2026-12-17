from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
import wave
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

SAMPLE_RATE = 16000
TARGET_RMS = 0.12
PEAK_LIMIT = 0.95
FADE_MS = 15.0
RMS_EPS = 1e-8

DEFAULT_JAV_MODEL = "facebook/mms-tts-jav"
DEFAULT_ARA_MODEL = "facebook/mms-tts-ara"
DEFAULT_ARA_PIPER_BIN = "/root/venvs/piper-id-22k/bin/piper"
DEFAULT_ARA_PIPER_MODEL = "/root/ocr-pegon-work/piper_ara_kareem/ar/ar_JO/kareem/medium/ar_JO-kareem-medium.onnx"
DEFAULT_ARA_PIPER_REPO = "rhasspy/piper-voices"
DEFAULT_ARA_PIPER_SUBPATH = "ar/ar_JO/kareem/medium/ar_JO-kareem-medium.onnx"

ARABIC_SCRIPT_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]")
LATIN_LETTER_RE = re.compile(r"[A-Za-z]")
WHITESPACE_RE = re.compile(r"\s+")
SPACE_BEFORE_PUNCT_RE = re.compile(r"\s+([,.])")
MULTI_PUNCT_RE = re.compile(r"([,.])\1+")
SAFE_STEM_RE = re.compile(r"[^A-Za-z0-9._-]+")

APOSTROPHE_TRANSLATION = str.maketrans({
    "\u2018": "'",
    "\u2019": "'",
    "\u02bb": "'",
    "\u02bc": "'",
    "`": "'",
    "-": " ",
    "\u2013": " ",
    "\u2014": " ",
    "/": " ",
})

DIACRITIC_TRANSLATION = str.maketrans({
    "\u00e9": "e",
    "\u00e8": "e",
    "\u00ea": "e",
    "\u00eb": "e",
    "\u00e1": "a",
    "\u00e0": "a",
    "\u00e2": "a",
    "\u00ed": "i",
    "\u00ec": "i",
    "\u00ee": "i",
    "\u00f3": "o",
    "\u00f2": "o",
    "\u00f4": "o",
    "\u00fa": "u",
    "\u00f9": "u",
    "\u00fb": "u",
})

PESANTREN_PHRASE_SUBSTITUTIONS: tuple[tuple[str, str], ...] = (
    ("bismillahirrahmanirrahim", "bismillahir rohmanir rohim"),
    ("alhamdulillahi rabbil alamin", "alhamdulillahi robbil alamin"),
    ("shallallahu alaihi wasallam", "shollallohu alaihi wasallam"),
    ("sallallahu alaihi wasallam", "shollallohu alaihi wasallam"),
    ("radhiyallahu anhuma", "rodhiyallohu anhuma"),
    ("radhiyallahu anhum", "rodhiyallohu anhum"),
    ("radhiyallahu anha", "rodhiyallohu anha"),
    ("radhiyallahu anhu", "rodhiyallohu anhu"),
    ("subhanahu wa ta'ala", "subhanahu wataala"),
    ("subhanahu wata'ala", "subhanahu wataala"),
    ("allahumma sholli", "allohumma solli"),
    ("allahumma shalli", "allohumma solli"),
    ("laa ilaaha illallah", "la ilaha illalloh"),
    ("la ilaha illallah", "la ilaha illalloh"),
)

PESANTREN_TERM_SUBSTITUTIONS: tuple[tuple[str, str], ...] = (
    ("astaghfirullah", "astagfirulloh"),
    ("insyaallah", "insaalloh"),
    ("inshaallah", "insaalloh"),
    ("masyaallah", "masaalloh"),
    ("rasulullah", "rosululloh"),
    ("nabiyyullah", "nabiyulloh"),
    ("maghfirah", "magfiroh"),
    ("syari'at", "sariat"),
    ("syariat", "sariat"),
    ("akhirat", "akirat"),
    ("allah", "alloh"),
    ("fardhu", "fardu"),
    ("sholat", "solat"),
    ("shalat", "solat"),
    ("syarat", "sarat"),
    ("khusyuk", "kusuk"),
    ("hadits", "hadis"),
    ("rahmat", "rohmat"),
    ("rahmah", "rohmah"),
    ("taubat", "tobat"),
    ("sunnah", "sunah"),
    ("dzikir", "dikir"),
    ("qadha", "kodo"),
    ("wudhu", "wudu"),
    ("khauf", "kouf"),
    ("i'rab", "ikrob"),
    ("irab", "ikrob"),
    ("dzat", "dat"),
    ("dzar", "dar"),
)

PHONETIC_CHAR_SUBSTITUTIONS: tuple[tuple[str, str], ...] = (
    ("q", "k"),
    ("v", "f"),
    ("x", "ks"),
)

_COMPILED_SUBSTITUTIONS: tuple[tuple[re.Pattern[str], str], ...] = tuple(
    (re.compile(rf"(?<!\w){re.escape(src)}(?!\w)"), dst)
    for src, dst in (PESANTREN_PHRASE_SUBSTITUTIONS + PESANTREN_TERM_SUBSTITUTIONS)
)


@dataclass(frozen=True)
class GandulSegment:
    arabic: str | None
    javanese: str | None


@dataclass(frozen=True)
class BatchItem:
    stem: str
    lines: tuple[str, ...]


@dataclass(frozen=True)
class SynthesisConfig:
    jav_model: str
    ara_model: str
    device: str
    speaking_rate: float
    pause_mid: float
    pause_clause: float
    ara_engine: str = "auto"
    ara_piper_bin: str = DEFAULT_ARA_PIPER_BIN
    ara_piper_model: str = DEFAULT_ARA_PIPER_MODEL


def has_arabic(text: str) -> bool:
    return bool(ARABIC_SCRIPT_RE.search(text))


def parse_gandul_line(line: str) -> GandulSegment:
    cleaned = line.strip()
    if not cleaned:
        return GandulSegment(arabic=None, javanese=None)

    split_pair: tuple[str, str] | None = None
    if " : " in cleaned:
        left, right = cleaned.split(" : ", 1)
        split_pair = (left.strip(), right.strip())
    elif ":" in cleaned:
        left, right = cleaned.split(":", 1)
        left_s, right_s = left.strip(), right.strip()
        if has_arabic(left_s) and right_s and not has_arabic(right_s):
            split_pair = (left_s, right_s)

    if split_pair is not None:
        left_s, right_s = split_pair
        if has_arabic(left_s):
            return GandulSegment(
                arabic=left_s or None,
                javanese=right_s or None,
            )

    if has_arabic(cleaned) and not LATIN_LETTER_RE.search(cleaned):
        return GandulSegment(arabic=cleaned, javanese=None)

    return GandulSegment(arabic=None, javanese=cleaned)


def normalize_pesantren_javanese(text: str, vocab: set[str] | None = None) -> str:
    normalized = text.lower().translate(APOSTROPHE_TRANSLATION).translate(DIACRITIC_TRANSLATION)
    normalized = WHITESPACE_RE.sub(" ", normalized).strip()

    for pattern, replacement in _COMPILED_SUBSTITUTIONS:
        normalized = pattern.sub(replacement, normalized)

    for src, dst in PHONETIC_CHAR_SUBSTITUTIONS:
        normalized = normalized.replace(src, dst)

    normalized = normalized.replace(";", ",").replace(":", ",").replace("!", ".").replace("?", ".")
    normalized = normalized.replace("'", "")

    allowed_pause = {" ", ",", "."}
    if vocab is not None:
        normalized = "".join(ch for ch in normalized if ch in vocab or ch in allowed_pause)
    else:
        normalized = "".join(
            ch for ch in normalized if ("a" <= ch <= "z") or ch in allowed_pause
        )

    normalized = SPACE_BEFORE_PUNCT_RE.sub(r"\1", normalized)
    normalized = MULTI_PUNCT_RE.sub(r"\1", normalized)
    normalized = WHITESPACE_RE.sub(" ", normalized).strip(" ,")
    return normalized


def remove_dc_offset(audio: np.ndarray) -> np.ndarray:
    arr = np.asarray(audio, dtype=np.float32).reshape(-1)
    if arr.size == 0:
        return arr
    return (arr - np.float32(np.mean(arr, dtype=np.float64))).astype(np.float32, copy=False)


def match_rms_and_limit(
    audio: np.ndarray,
    target_rms: float = TARGET_RMS,
    peak_limit: float = PEAK_LIMIT,
) -> np.ndarray:
    arr = np.asarray(audio, dtype=np.float32).reshape(-1)
    if arr.size == 0:
        return arr

    rms = float(np.sqrt(np.mean(np.square(arr, dtype=np.float64))))
    if rms > RMS_EPS:
        arr = arr * np.float32(target_rms / rms)

    knee = peak_limit * 0.85
    headroom = peak_limit - knee
    abs_arr = np.abs(arr)
    if float(np.max(abs_arr)) > knee:
        excess = np.maximum(abs_arr - knee, 0.0)
        limited_abs = np.where(
            abs_arr > knee,
            knee + headroom * np.tanh(excess / headroom),
            abs_arr,
        )
        arr = (np.sign(arr) * limited_abs).astype(np.float32)

    return np.clip(arr, -peak_limit, peak_limit).astype(np.float32, copy=False)


def apply_cosine_fade(
    audio: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    fade_ms: float = FADE_MS,
) -> np.ndarray:
    arr = np.asarray(audio, dtype=np.float32).reshape(-1).copy()
    if arr.size == 0 or fade_ms <= 0.0:
        return arr

    fade_samples = min(int(round(sample_rate * fade_ms / 1000.0)), arr.size // 2)
    if fade_samples <= 0:
        return arr

    ramp = (0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, fade_samples, dtype=np.float32)))).astype(
        np.float32
    )
    arr[:fade_samples] *= ramp
    arr[-fade_samples:] *= ramp[::-1]
    return arr


def postprocess_segment(
    audio: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    target_rms: float = TARGET_RMS,
    peak_limit: float = PEAK_LIMIT,
    fade_ms: float = FADE_MS,
) -> np.ndarray:
    arr = remove_dc_offset(audio)
    arr = match_rms_and_limit(arr, target_rms=target_rms, peak_limit=peak_limit)
    arr = apply_cosine_fade(arr, sample_rate=sample_rate, fade_ms=fade_ms)
    return arr


def resample_linear(audio: np.ndarray, src_rate: int, dst_rate: int = SAMPLE_RATE) -> np.ndarray:
    arr = np.asarray(audio, dtype=np.float32).reshape(-1)
    if arr.size == 0 or src_rate == dst_rate:
        return arr
    dst_len = max(1, int(round(arr.size * dst_rate / src_rate)))
    src_positions = np.linspace(0.0, float(arr.size - 1), num=dst_len, dtype=np.float64)
    return np.interp(src_positions, np.arange(arr.size, dtype=np.float64), arr).astype(np.float32)


def make_silence(seconds: float, sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    n_samples = max(0, int(round(seconds * sample_rate)))
    return np.zeros(n_samples, dtype=np.float32)


def concatenate_segments(
    segments: Sequence[np.ndarray],
    pause_seconds: float,
    sample_rate: int = SAMPLE_RATE,
) -> np.ndarray:
    non_empty = [
        np.asarray(seg, dtype=np.float32).reshape(-1)
        for seg in segments
        if np.asarray(seg).size > 0
    ]
    if not non_empty:
        return np.zeros(0, dtype=np.float32)
    if len(non_empty) == 1:
        return non_empty[0]

    gap = make_silence(pause_seconds, sample_rate=sample_rate)
    pieces: list[np.ndarray] = []
    for idx, seg in enumerate(non_empty):
        if idx > 0 and gap.size > 0:
            pieces.append(gap)
        pieces.append(seg)
    return np.concatenate(pieces).astype(np.float32, copy=False)


def write_wav_16k_mono(path: Path, audio: np.ndarray, sample_rate: int = SAMPLE_RATE) -> None:
    arr = np.asarray(audio, dtype=np.float32).reshape(-1)
    clipped = np.clip(arr, -1.0, 1.0)
    pcm16 = np.round(clipped * 32767.0).astype("<i2")

    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16.tobytes())


def _sanitize_stem(raw: str, fallback: str) -> str:
    cleaned = SAFE_STEM_RE.sub("_", raw).strip("._-")
    return cleaned or fallback


def load_jsonl_items(jsonl_path: Path) -> list[BatchItem]:
    items: list[BatchItem] = []
    used_stems: set[str] = set()

    with jsonl_path.open("r", encoding="utf-8") as fh:
        for line_no, raw_line in enumerate(fh, start=1):
            stripped = raw_line.strip()
            if not stripped:
                continue
            record: dict[str, Any] = json.loads(stripped)

            lines: list[str] = []
            translations = record.get("translations")
            if isinstance(translations, list):
                for entry in translations:
                    if isinstance(entry, dict):
                        gandul = entry.get("gandul")
                        if isinstance(gandul, str) and gandul.strip():
                            lines.append(gandul.strip())

            if not lines:
                gandul_top = record.get("gandul")
                if isinstance(gandul_top, str) and gandul_top.strip():
                    lines.append(gandul_top.strip())
                else:
                    gandul_text = record.get("gandul_text")
                    if isinstance(gandul_text, str) and gandul_text.strip():
                        lines.extend(
                            ln.strip() for ln in gandul_text.splitlines() if ln.strip()
                        )

            if not lines:
                continue

            fallback_stem = f"item_{line_no:04d}"
            raw_id = record.get("image")
            if isinstance(raw_id, str) and raw_id.strip():
                base_stem = _sanitize_stem(Path(raw_id.strip()).stem, fallback_stem)
            elif record.get("id") is not None:
                base_stem = _sanitize_stem(str(record["id"]), fallback_stem)
            else:
                base_stem = fallback_stem

            stem = base_stem
            if stem in used_stems:
                stem = f"{base_stem}_{line_no:04d}"
            used_stems.add(stem)
            items.append(BatchItem(stem=stem, lines=tuple(lines)))

    return items


class DualVitsSynthesizer:
    def __init__(self, config: SynthesisConfig) -> None:
        self.config = config
        self._torch: Any = None
        self._device: str | None = None
        self._jav_bundle: tuple[Any, Any, set[str]] | None = None
        self._ara_bundle: tuple[Any, Any, set[str]] | None = None
        self._ara_piper_checked: bool = False
        self._ara_piper_bin_resolved: str | None = None
        self._ara_piper_model_resolved: Path | None = None

    def _ensure_torch(self) -> tuple[Any, str]:
        if self._torch is None:
            import torch

            self._torch = torch
            if self.config.device == "auto":
                self._device = "cuda" if torch.cuda.is_available() else "cpu"
            else:
                self._device = self.config.device
        assert self._device is not None
        return self._torch, self._device

    def _load_vits(self, model_id_or_path: str) -> tuple[Any, Any, set[str]]:
        _, device = self._ensure_torch()
        from transformers import AutoTokenizer, VitsModel

        tokenizer = AutoTokenizer.from_pretrained(model_id_or_path)
        model = VitsModel.from_pretrained(model_id_or_path)
        model.speaking_rate = self.config.speaking_rate
        model.to(device)
        model.eval()
        vocab = set(tokenizer.get_vocab().keys())
        return tokenizer, model, vocab

    def _get_jav(self) -> tuple[Any, Any, set[str]]:
        if self._jav_bundle is None:
            self._jav_bundle = self._load_vits(self.config.jav_model)
        return self._jav_bundle

    def _get_ara(self) -> tuple[Any, Any, set[str]]:
        if self._ara_bundle is None:
            print(f"Arabic TTS engine: MMS ({self.config.ara_model})", flush=True)
            self._ara_bundle = self._load_vits(self.config.ara_model)
        return self._ara_bundle

    def _resolve_ara_piper_bin(self) -> str | None:
        if self._ara_piper_checked:
            return self._ara_piper_bin_resolved
        self._ara_piper_checked = True

        if self.config.ara_engine == "mms":
            return None

        candidate = Path(self.config.ara_piper_bin)
        resolved: str | None = None
        if candidate.is_file():
            resolved = str(candidate)
        else:
            resolved = shutil.which("piper")

        if self.config.ara_engine == "piper" and resolved is None:
            raise FileNotFoundError(
                f"Piper binary not found at {self.config.ara_piper_bin!r} or on PATH."
            )

        self._ara_piper_bin_resolved = resolved
        if resolved is not None:
            print(
                f"Arabic TTS engine: Piper ({resolved}, model={self.config.ara_piper_model})",
                flush=True,
            )
        return resolved

    def _ensure_ara_piper_model(self) -> Path:
        if self._ara_piper_model_resolved is not None:
            return self._ara_piper_model_resolved

        model_path = Path(self.config.ara_piper_model)
        config_path = Path(f"{model_path}.json")
        if not (model_path.is_file() and config_path.is_file()):
            from huggingface_hub import hf_hub_download

            model_path.parent.mkdir(parents=True, exist_ok=True)
            if not model_path.is_file():
                cached_onnx = Path(
                    hf_hub_download(
                        repo_id=DEFAULT_ARA_PIPER_REPO,
                        filename=DEFAULT_ARA_PIPER_SUBPATH,
                    )
                )
                shutil.copy2(cached_onnx, model_path)
            if not config_path.is_file():
                cached_json = Path(
                    hf_hub_download(
                        repo_id=DEFAULT_ARA_PIPER_REPO,
                        filename=f"{DEFAULT_ARA_PIPER_SUBPATH}.json",
                    )
                )
                shutil.copy2(cached_json, config_path)

        self._ara_piper_model_resolved = model_path
        return model_path

    def _run_piper_arabic(self, text: str, piper_bin: str) -> np.ndarray:
        model_path = self._ensure_ara_piper_model()
        length_scale = 1.0 / self.config.speaking_rate

        with tempfile.TemporaryDirectory(prefix="kitab_piper_") as tmp_dir:
            tmp_wav = Path(tmp_dir) / "ara.wav"
            cmd = [
                piper_bin,
                "--model",
                str(model_path),
                "--length_scale",
                f"{length_scale:.4f}",
                "--output_file",
                str(tmp_wav),
            ]
            subprocess.run(
                cmd,
                input=f"{text}\n",
                text=True,
                encoding="utf-8",
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
            )
            with wave.open(str(tmp_wav), "rb") as wf:
                n_channels = wf.getnchannels()
                sampwidth = wf.getsampwidth()
                src_rate = wf.getframerate()
                raw_frames = wf.readframes(wf.getnframes())

        if sampwidth != 2:
            raise ValueError(f"Expected 16-bit PCM WAV from Piper, got {sampwidth * 8}-bit")
        pcm = np.frombuffer(raw_frames, dtype="<i2")
        if n_channels > 1:
            pcm = pcm.reshape(-1, n_channels).mean(axis=1)
        audio = pcm.astype(np.float32) / 32768.0
        if src_rate != SAMPLE_RATE:
            audio = resample_linear(audio, src_rate=src_rate, dst_rate=SAMPLE_RATE)
        return postprocess_segment(audio, sample_rate=SAMPLE_RATE)

    def _run_vits(self, text: str, tokenizer: Any, model: Any) -> np.ndarray:
        torch, device = self._ensure_torch()
        inputs = tokenizer(text, return_tensors="pt")
        if inputs["input_ids"].numel() == 0:
            return np.zeros(0, dtype=np.float32)
        inputs = {k: v.to(device) for k, v in inputs.items()}
        with torch.inference_mode():
            waveform = model(**inputs).waveform
        audio = waveform.squeeze().detach().cpu().numpy().astype(np.float32)
        src_rate = int(getattr(model.config, "sampling_rate", SAMPLE_RATE))
        if src_rate != SAMPLE_RATE:
            audio = resample_linear(audio, src_rate=src_rate, dst_rate=SAMPLE_RATE)
        return postprocess_segment(audio, sample_rate=SAMPLE_RATE)

    def synthesize_arabic(self, text: str) -> np.ndarray:
        cleaned = text.strip()
        if not cleaned:
            return np.zeros(0, dtype=np.float32)
        piper_bin = self._resolve_ara_piper_bin()
        if piper_bin is not None:
            return self._run_piper_arabic(cleaned, piper_bin)
        tokenizer, model, _ = self._get_ara()
        return self._run_vits(cleaned, tokenizer, model)

    def synthesize_javanese(self, text: str) -> np.ndarray:
        tokenizer, model, vocab = self._get_jav()
        normalized = normalize_pesantren_javanese(text, vocab=vocab)
        if not normalized:
            return np.zeros(0, dtype=np.float32)
        return self._run_vits(normalized, tokenizer, model)

    def synthesize_line(self, line: str) -> np.ndarray:
        segment = parse_gandul_line(line)
        parts: list[np.ndarray] = []
        if segment.arabic:
            parts.append(self.synthesize_arabic(segment.arabic))
        if segment.javanese:
            parts.append(self.synthesize_javanese(segment.javanese))
        return concatenate_segments(parts, pause_seconds=self.config.pause_mid)

    def synthesize_lines(self, lines: Sequence[str]) -> np.ndarray:
        clause_audios = [self.synthesize_line(line) for line in lines]
        return concatenate_segments(clause_audios, pause_seconds=self.config.pause_clause)


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Synthesize Kitab Kuning Makna Gandul audio using a Dual-TTS VITS pipeline "
            "(Arabic Matan + Javanese Makna Gandul)."
        )
    )
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument(
        "--text",
        type=str,
        default=None,
        help="Single line in '<matan arab> : <makna gandul jawa>' or Javanese-only format.",
    )
    source.add_argument(
        "--input-jsonl",
        type=Path,
        default=None,
        help="Path to JSONL output from 10_bulk_kitab_pipeline.py for batch synthesis.",
    )
    parser.add_argument(
        "--out-wav",
        type=Path,
        default=Path("samples/out.wav"),
        help="Output WAV path for --text mode (default: samples/out.wav).",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path("samples/batch_out"),
        help="Output directory for --input-jsonl batch mode (default: samples/batch_out).",
    )
    parser.add_argument(
        "--jav-model",
        type=str,
        default=DEFAULT_JAV_MODEL,
        help=f"HF model ID or local path for Javanese VITS (default: {DEFAULT_JAV_MODEL}).",
    )
    parser.add_argument(
        "--ara-model",
        type=str,
        default=DEFAULT_ARA_MODEL,
        help=f"HF model ID or local path for Arabic VITS (default: {DEFAULT_ARA_MODEL}).",
    )
    parser.add_argument(
        "--ara-engine",
        type=str,
        choices=("auto", "piper", "mms"),
        default="auto",
        help="Arabic TTS engine: piper (harakat-accurate), mms, or auto (default: auto).",
    )
    parser.add_argument(
        "--ara-piper-bin",
        type=str,
        default=DEFAULT_ARA_PIPER_BIN,
        help=f"Path to Piper CLI binary for Arabic TTS (default: {DEFAULT_ARA_PIPER_BIN}).",
    )
    parser.add_argument(
        "--ara-piper-model",
        type=str,
        default=DEFAULT_ARA_PIPER_MODEL,
        help=f"Path to Piper Arabic ONNX model (default: {DEFAULT_ARA_PIPER_MODEL}).",
    )
    parser.add_argument(
        "--device",
        type=str,
        choices=("auto", "cuda", "cpu"),
        default="auto",
        help="Torch inference device (default: auto).",
    )
    parser.add_argument(
        "--speaking-rate",
        type=float,
        default=0.92,
        help="VITS speaking rate applied to model.speaking_rate (default: 0.92).",
    )
    parser.add_argument(
        "--pause-mid",
        type=float,
        default=0.28,
        help="Silence seconds between Arabic matan and Makna Gandul (default: 0.28).",
    )
    parser.add_argument(
        "--pause-clause",
        type=float,
        default=0.60,
        help="Silence seconds between clauses in batch mode (default: 0.60).",
    )
    return parser


def validate_args(args: argparse.Namespace) -> SynthesisConfig:
    if args.speaking_rate <= 0.0:
        raise ValueError(f"--speaking-rate must be > 0, got {args.speaking_rate}")
    if args.pause_mid < 0.0:
        raise ValueError(f"--pause-mid must be >= 0, got {args.pause_mid}")
    if args.pause_clause < 0.0:
        raise ValueError(f"--pause-clause must be >= 0, got {args.pause_clause}")
    if args.input_jsonl is not None and not args.input_jsonl.is_file():
        raise FileNotFoundError(f"--input-jsonl not found: {args.input_jsonl}")
    return SynthesisConfig(
        jav_model=args.jav_model,
        ara_model=args.ara_model,
        device=args.device,
        speaking_rate=args.speaking_rate,
        pause_mid=args.pause_mid,
        pause_clause=args.pause_clause,
        ara_engine=args.ara_engine,
        ara_piper_bin=args.ara_piper_bin,
        ara_piper_model=args.ara_piper_model,
    )


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    config = validate_args(args)
    synth = DualVitsSynthesizer(config)

    if args.text is not None:
        audio = synth.synthesize_line(args.text)
        if audio.size == 0:
            raise ValueError("Input --text produced empty audio.")
        write_wav_16k_mono(args.out_wav, audio, sample_rate=SAMPLE_RATE)
        duration = audio.size / SAMPLE_RATE
        print(f"Wrote {args.out_wav} ({duration:.2f}s, {SAMPLE_RATE} Hz mono 16-bit PCM)")
        return 0

    items = load_jsonl_items(args.input_jsonl)
    if not items:
        raise ValueError(f"No synthesizable gandul entries found in {args.input_jsonl}")

    args.out_dir.mkdir(parents=True, exist_ok=True)
    for item in items:
        audio = synth.synthesize_lines(item.lines)
        if audio.size == 0:
            continue
        out_path = args.out_dir / f"{item.stem}.wav"
        write_wav_16k_mono(out_path, audio, sample_rate=SAMPLE_RATE)
        duration = audio.size / SAMPLE_RATE
        print(f"Wrote {out_path} ({len(item.lines)} clauses, {duration:.2f}s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
