import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const PORT = Number(process.env.PORT) || 3100;
const ROOT_DIR = path.resolve(import.meta.dir, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "web", "public");
const UPLOADS_DIR = path.join(ROOT_DIR, "web", "uploads");
const OUTPUT_BULK_DIR = path.join(ROOT_DIR, "output_bulk");
const SAMPLE_JSONL = path.join(OUTPUT_BULK_DIR, "results.jsonl");
const SAMPLE_WAV_DIR = path.join(OUTPUT_BULK_DIR, "tts_wavs");
const JOBS_DIR = path.join(OUTPUT_BULK_DIR, "jobs");
const LOCAL_GEMMA_PATH = path.join(ROOT_DIR, "models", "gemma4_e2b_gandul_q4_k_m.gguf");
const WSL_FALLBACK_GEMMA = "/root/ocr-pegon-work/gemma4_e2b_gandul_v3_q4_k_m.gguf";
const WSL_PIPELINE_SCRIPT = "/mnt/d/kerjaan/sampingan/kitab-gandul-tts/scripts/run_kitab_pipeline.py";
const WSL_PYTHON_BIN = "/root/ocr-pegon-work/.venv/bin/python3";

const ALLOWED_EXTENSIONS = new Set([".pdf", ".jpg", ".jpeg", ".png", ".webp"]);
const MAX_LOG_LINES = 500;

mkdirSync(UPLOADS_DIR, { recursive: true });
mkdirSync(JOBS_DIR, { recursive: true });

interface ClauseTranslation {
  clause: string;
  gandul: string;
}

interface PageResult {
  image: string;
  ocr_text: string;
  clauses: string[];
  translations: ClauseTranslation[];
  gandul_text: string;
  ocr_sec: number;
  gandul_sec: number;
  total_sec: number;
}

type JobStatus = "running" | "completed" | "failed";

interface JobState {
  id: string;
  status: JobStatus;
  logs: string[];
  results: PageResult[];
  audioFiles: string[];
  error: string | null;
}

const jobs = new Map<string, JobState>();

export function toWslPath(winPath: string): string {
  const resolved = path.resolve(winPath);
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(resolved);
  if (!match) {
    return resolved.replace(/\\/g, "/");
  }
  const drive = match[1].toLowerCase();
  const rest = match[2].replace(/\\/g, "/");
  return `/mnt/${drive}/${rest}`;
}

function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^A-Za-z0-9._-]/g, "_");
  return base || "upload";
}

function readJsonlResults(filePath: string): PageResult[] {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, "utf8");
  const results: PageResult[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      results.push(JSON.parse(trimmed) as PageResult);
    } catch {
      // Skip malformed partial lines
    }
  }
  return results;
}

function listWavFiles(dirPath: string): string[] {
  if (!existsSync(dirPath)) return [];
  return readdirSync(dirPath)
    .filter((f) => f.toLowerCase().endsWith(".wav"))
    .sort();
}

function safeResolveWav(baseDir: string, rawName: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawName);
  } catch {
    return null;
  }
  if (
    !decoded ||
    decoded.includes("\0") ||
    decoded.includes("/") ||
    decoded.includes("\\") ||
    decoded.includes("..") ||
    !decoded.toLowerCase().endsWith(".wav")
  ) {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, decoded);
  if (!target.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  if (!existsSync(target)) {
    return null;
  }
  return target;
}

function serveWavWithRange(req: Request, filePath: string): Response {
  const stat = statSync(filePath);
  const total = stat.size;
  const rangeHeader = req.headers.get("range");
  const file = Bun.file(filePath);

  if (!rangeHeader) {
    return new Response(file, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": String(total),
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-cache",
      },
    });
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    return new Response("Invalid Range", {
      status: 416,
      headers: { "Content-Range": `bytes */${total}` },
    });
  }

  let start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : total - 1;

  if (!match[1] && match[2]) {
    const suffixLen = Number(match[2]);
    start = Math.max(0, total - suffixLen);
    end = total - 1;
  }

  if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
    return new Response("Range Not Satisfiable", {
      status: 416,
      headers: { "Content-Range": `bytes */${total}` },
    });
  }

  end = Math.min(end, total - 1);
  const chunkSize = end - start + 1;

  return new Response(file.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Type": "audio/wav",
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Content-Length": String(chunkSize),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache",
    },
  });
}

function appendLogs(job: JobState, chunk: string): void {
  const lines = chunk.split(/\n/);
  for (const rawLine of lines) {
    const line = rawLine.split("\r").pop()?.trim() ?? "";
    if (!line) continue;
    if (/Loading weights:.*\d+%/.test(line) || /\d+it\/s\]/.test(line)) continue;
    job.logs.push(line);
  }
  if (job.logs.length > MAX_LOG_LINES) {
    job.logs.splice(0, job.logs.length - MAX_LOG_LINES);
  }
}

async function streamToJobLogs(
  stream: ReadableStream<Uint8Array> | null,
  job: JobState,
): Promise<void> {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lastNewline = buffer.lastIndexOf("\n");
    if (lastNewline !== -1) {
      appendLogs(job, buffer.slice(0, lastNewline));
      buffer = buffer.slice(lastNewline + 1);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    appendLogs(job, buffer);
  }
}

function runPipelineJob(
  job: JobState,
  uploadWinPath: string,
  jobWinDir: string,
  pages: string,
  maxClauses: number,
  enableTts: boolean,
  ttsRate: number,
): void {
  const wslUploadPath = toWslPath(uploadWinPath);
  const wslJobDir = toWslPath(jobWinDir);
  const wslGemmaPath = existsSync(LOCAL_GEMMA_PATH)
    ? toWslPath(LOCAL_GEMMA_PATH)
    : WSL_FALLBACK_GEMMA;

  const args: string[] = [
    "-d",
    "Ubuntu-2",
    "--",
    WSL_PYTHON_BIN,
    "-u",
    WSL_PIPELINE_SCRIPT,
    "--input",
    wslUploadPath,
    "--out-jsonl",
    `${wslJobDir}/results.jsonl`,
    "--out-md",
    `${wslJobDir}/results.md`,
    "--max-clauses",
    String(maxClauses),
    "--gemma-gguf",
    wslGemmaPath,
  ];

  if (pages) {
    args.push("--pages", pages);
  }

  if (enableTts) {
    args.push(
      "--tts",
      "--tts-out-dir",
      `${wslJobDir}/tts_wavs`,
      "--tts-rate",
      String(ttsRate),
    );
  }

  appendLogs(job, `$ wsl ${args.join(" ")}`);

  const proc = Bun.spawn(["wsl", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });

  Promise.all([
    streamToJobLogs(proc.stdout, job),
    streamToJobLogs(proc.stderr, job),
    proc.exited,
  ])
    .then(([, , exitCode]) => {
      if (exitCode === 0) {
        job.results = readJsonlResults(path.join(jobWinDir, "results.jsonl"));
        job.audioFiles = listWavFiles(path.join(jobWinDir, "tts_wavs"));
        job.status = "completed";
        appendLogs(job, `Pipeline selesai (exit code 0). Halaman: ${job.results.length}.`);
      } else {
        job.status = "failed";
        job.error = `Pipeline berhenti dengan exit code ${exitCode}. Periksa log untuk detail.`;
        appendLogs(job, job.error);
      }
    })
    .catch((err: unknown) => {
      job.status = "failed";
      job.error = err instanceof Error ? err.message : String(err);
      appendLogs(job, `Error: ${job.error}`);
    });
}

function serveStatic(fileName: string, contentType: string): Response {
  const filePath = path.join(PUBLIC_DIR, fileName);
  if (!existsSync(filePath)) {
    return new Response("Not Found", { status: 404 });
  }
  return new Response(Bun.file(filePath), {
    headers: { "Content-Type": contentType },
  });
}

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const { pathname } = url;

    if (req.method === "GET" && pathname === "/") {
      return serveStatic("index.html", "text/html; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/styles.css") {
      return serveStatic("styles.css", "text/css; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/app.js") {
      return serveStatic("app.js", "application/javascript; charset=utf-8");
    }

    if (req.method === "GET" && pathname === "/api/samples") {
      const results = readJsonlResults(SAMPLE_JSONL);
      const audioFiles = listWavFiles(SAMPLE_WAV_DIR);
      return Response.json({
        available: results.length > 0,
        results,
        audioFiles,
      });
    }

    if (req.method === "GET" && pathname.startsWith("/api/sample-audio/")) {
      const name = pathname.slice("/api/sample-audio/".length);
      const resolved = safeResolveWav(SAMPLE_WAV_DIR, name);
      if (!resolved) {
        return Response.json({ error: "Audio sample not found" }, { status: 404 });
      }
      return serveWavWithRange(req, resolved);
    }

    if (req.method === "POST" && pathname === "/api/run") {
      let formData: FormData;
      try {
        formData = await req.formData();
      } catch {
        return Response.json({ error: "Body harus multipart/form-data" }, { status: 400 });
      }

      const file = formData.get("file");
      if (!(file instanceof File) || file.size === 0) {
        return Response.json({ error: "File kitab (.pdf atau gambar) wajib diunggah." }, { status: 400 });
      }

      const ext = path.extname(file.name).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        return Response.json(
          { error: "Format tidak didukung. Gunakan .pdf, .jpg, .jpeg, .png, atau .webp." },
          { status: 400 },
        );
      }

      const pagesRaw = String(formData.get("pages") ?? "").trim();
      if (pagesRaw && !/^[0-9,\-\s]+$/.test(pagesRaw)) {
        return Response.json(
          { error: "Format halaman tidak valid. Contoh: 10 atau 1-5,10." },
          { status: 400 },
        );
      }

      const maxClausesNum = Number(formData.get("maxClauses") ?? 8);
      const maxClauses = Number.isFinite(maxClausesNum) && maxClausesNum >= 0
        ? Math.floor(maxClausesNum)
        : 8;

      const enableTtsVal = formData.get("enableTts");
      const enableTts = enableTtsVal === "true" || enableTtsVal === "on" || enableTtsVal === "1";

      const ttsRateNum = Number(formData.get("ttsRate") ?? 0.92);
      const ttsRate = Number.isFinite(ttsRateNum) && ttsRateNum >= 0.5 && ttsRateNum <= 1.5
        ? ttsRateNum
        : 0.92;

      const jobId = crypto.randomUUID().slice(0, 8);
      const sanitizedName = sanitizeFilename(file.name);
      const uploadPath = path.join(UPLOADS_DIR, `${jobId}_${sanitizedName}`);
      const jobDir = path.join(JOBS_DIR, jobId);

      mkdirSync(jobDir, { recursive: true });
      await Bun.write(uploadPath, file);

      const job: JobState = {
        id: jobId,
        status: "running",
        logs: [`File diterima: ${sanitizedName} (${Math.round(file.size / 1024)} KB)`],
        results: [],
        audioFiles: [],
        error: null,
      };
      jobs.set(jobId, job);

      runPipelineJob(job, uploadPath, jobDir, pagesRaw, maxClauses, enableTts, ttsRate);

      return Response.json({ jobId }, { status: 202 });
    }

    if (req.method === "GET" && pathname.startsWith("/api/jobs/")) {
      const id = pathname.slice("/api/jobs/".length);
      const job = jobs.get(id);
      if (!job) {
        return Response.json({ error: "Job tidak ditemukan" }, { status: 404 });
      }
      return Response.json(job);
    }

    if (req.method === "GET" && pathname.startsWith("/api/audio/")) {
      const rest = pathname.slice("/api/audio/".length);
      const slashIdx = rest.indexOf("/");
      if (slashIdx <= 0) {
        return Response.json({ error: "Path audio tidak valid" }, { status: 400 });
      }
      const jobId = rest.slice(0, slashIdx);
      const name = rest.slice(slashIdx + 1);
      if (!/^[a-zA-Z0-9_-]+$/.test(jobId)) {
        return Response.json({ error: "Job ID tidak valid" }, { status: 400 });
      }
      const wavDir = path.join(JOBS_DIR, jobId, "tts_wavs");
      const resolved = safeResolveWav(wavDir, name);
      if (!resolved) {
        return Response.json({ error: "File audio tidak ditemukan" }, { status: 404 });
      }
      return serveWavWithRange(req, resolved);
    }

    return Response.json({ error: "Not Found" }, { status: 404 });
  },
});

console.log(`Kitab Gandul TTS Studio listening on http://localhost:${server.port}`);
