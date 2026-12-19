# Kitab Gandul TTS

Pipeline 3-tahap untuk memproses kitab kuning (PDF atau gambar halaman) menjadi teks Arab, terjemahan **Makna Gandul Jawa Pesantren**, dan audio **Dual-TTS Arab + Jawa** (16 kHz mono WAV).

A 3-stage pipeline that turns Arabic kitab scans (PDF or page images) into OCR text, **Javanese Pesantren Makna Gandul** clause translations, and **Dual-TTS Arabic + Javanese** speech audio.

## Arsitektur Pipeline / Pipeline Stages

1. **Stage 1 — Waraqa OCR (CPU ONNX)**
   - Mengekstrak teks Arab per halaman dari file `.pdf` maupun gambar (`.jpg`, `.jpeg`, `.png`, `.webp`) menggunakan `waraqa`.
   - Mendukung seleksi halaman PDF via `--pages` (contoh: `1-5,10`) dan paralelisme CPU via `--waraqa-workers`.
2. **Stage 2 — Gemma 4 E2B Makna Gandul (GGUF via `llama-server`)**
   - Membersihkan hasil OCR (menggabungkan *line-wrap*, menghapus nomor *footnote* dan fragmen kaligrafi/ornamen yang rusak), lalu memecah menjadi klausa Arab.
   - Menerjemahkan tiap klausa ke format `<matan arab> : <makna gandul jawa pesantren>` menggunakan model `gemma4_e2b_gandul_q4_k_m.gguf`.
   - Menyimpan hasil ke `output_bulk/results.jsonl` dan laporan `output_bulk/results.md`.
3. **Stage 3 — Dual-TTS Jawa + Arab (`scripts/kitab_tts.py`, opsional `--tts`)**
   - Membaca `results.jsonl` dan menyintesis matan Arab menggunakan `rhasspy/piper-voices` (`ar_JO-kareem-medium` ONNX via Piper CLI yang membaca harakat secara offline, dengan fallback otomatis ke `facebook/mms-tts-ara`) serta makna gandul Jawa (`facebook/mms-tts-jav`) dengan normalisasi pelafalan pesantren menjadi file `.wav` per halaman di `output_bulk/tts_wavs/`.
   - Pilihan engine Arab dapat diatur lewat `--ara-engine {auto,piper,mms}` (default: `auto`), `--ara-piper-bin`, dan `--ara-piper-model`. Model `ar_JO-kareem-medium.onnx` dan `.onnx.json` akan diunduh otomatis dari Hugging Face bila belum tersedia di path lokal.

## Instalasi / Setup

```bash
pip install -r requirements.txt
```

Pastikan tersedia:
- Binary `waraqa` (default: `/root/venv_waraqa/bin/waraqa`, atau atur via `--waraqa-bin`).
- Binary `llama-server` dari `llama.cpp` (default: `/root/ocr-pegon-work/llama.cpp/build_cuda/bin/llama-server`, atau atur via `--server-bin`).
- Model GGUF Gemma Makna Gandul di `models/gemma4_e2b_gandul_q4_k_m.gguf` (atau atur via `--gemma-gguf`).

### Pilihan Model Makna Gandul (GGUF)

| Model | Ukuran | Rekomendasi Perangkat | Hasil Uji |
| --- | --- | --- | --- |
| [`arbo-team/gemma-4-e2b-makna-gandul-gguf`](https://huggingface.co/arbo-team/gemma-4-e2b-makna-gandul-gguf) (`Q4_K_M`) | 3.24 GB | PC / GPU >= 6 GB VRAM (akurasi terbaik) | 0.60 dtk/klausa (RTX 5060 Ti) |
| [`arbo-team/gemma-3-1b-makna-gandul-gguf`](https://huggingface.co/arbo-team/gemma-3-1b-makna-gandul-gguf) (`Q6_K`) | 973 MB | Alternatif ringan & oke untuk laptop GPU 2 GB VRAM | VRAM 1.047/2.048 MiB, 4.43 dtk/klausa (MX150 2 GB) |

Untuk menjalankan pipeline memakai model ringan `Gemma 3 1B v4 Q6_K`, cukup arahkan flag `--gemma-gguf`:

```bash
python3 scripts/run_kitab_pipeline.py \
  --input examples/syarah_talim_sample.pdf \
  --pages 1-3 \
  --gemma-gguf models/gemma3_1b_gandul_v4_q6_k.gguf \
  --tts
```

## Contoh Penggunaan / Usage Examples

### 1. PDF Kitab (halaman 1–3, contoh bawaan `examples/syarah_talim_sample.pdf`) + Makna Gandul + Dual-TTS

Repositori ini menyertakan PDF contoh `examples/syarah_talim_sample.pdf` (3 halaman isi *Syarah Ta'lim al-Muta'allim*) untuk langsung mencoba pipeline:

```bash
python3 scripts/run_kitab_pipeline.py \
  --input examples/syarah_talim_sample.pdf \
  --pages 1-3 \
  --waraqa-workers 4 \
  --tts
```

### 2. Direktori Gambar Halaman (tanpa TTS)

```bash
python3 scripts/run_kitab_pipeline.py \
  --input path/to/pages_dir \
  --max-clauses 12 \
  --out-jsonl output_bulk/results.jsonl \
  --out-md output_bulk/results.md
```

### 3. Menjalankan Dual-TTS secara Terpisah / Standalone TTS

```bash
# Dari satu baris teks:
python3 scripts/kitab_tts.py \
  --text "اَلْحَمْدُ لِلّٰهِ : utawi sekabehane puji iku keduwe Allah" \
  --out-wav output_bulk/sample.wav

# Dari JSONL hasil pipeline:
python3 scripts/kitab_tts.py \
  --input-jsonl output_bulk/results.jsonl \
  --out-dir output_bulk/tts_wavs \
  --speaking-rate 0.92
```

## Web UI (Bun Studio)

Jalankan antarmuka web lokal menggunakan [Bun](https://bun.sh):

```bash
bun run start
```

Atau mode pengembangan dengan auto-reload:

```bash
bun run dev
```

Buka `http://localhost:3100` (atau atur port via `PORT=3200 bun run start`) untuk mengunggah PDF/foto kitab (misalnya `examples/syarah_talim_sample.pdf` — 3 halaman isi *Syarah Ta'lim al-Muta'allim*, atur rentang halaman `1-3` dan aktifkan opsi Dual-TTS), memantau log pipeline WSL2 secara langsung, membaca hasil makna gandul, dan memutar audio Dual-TTS.
