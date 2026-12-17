const form = document.getElementById("pipeline-form");
const fileInput = document.getElementById("file-input");
const dropzone = document.getElementById("dropzone");
const fileLabel = document.getElementById("file-label");
const pagesInput = document.getElementById("pages-input");
const maxClausesInput = document.getElementById("max-clauses-input");
const ttsRateInput = document.getElementById("tts-rate-input");
const ttsRateValue = document.getElementById("tts-rate-value");
const enableTtsInput = document.getElementById("enable-tts-input");
const runBtn = document.getElementById("run-btn");
const loadSampleBtn = document.getElementById("load-sample-btn");
const emptySampleBtn = document.getElementById("empty-sample-btn");
const statusBadge = document.getElementById("status-badge");
const liveLogs = document.getElementById("live-logs");
const folioLiveTail = document.getElementById("folio-live-tail");

const emptyState = document.getElementById("empty-state");
const loadingState = document.getElementById("loading-state");
const errorState = document.getElementById("error-state");
const errorMessage = document.getElementById("error-message");
const errorResetBtn = document.getElementById("error-reset-btn");
const resultState = document.getElementById("result-state");

let selectedFile = null;
let pollTimer = null;

function setStatus(status, label) {
  statusBadge.className = `status-badge status-${status}`;
  statusBadge.textContent = label;
}

function showView(view) {
  emptyState.hidden = view !== "empty";
  loadingState.hidden = view !== "loading";
  errorState.hidden = view !== "error";
  resultState.hidden = view !== "result";
}

function updateLogs(lines) {
  const text = lines.length > 0 ? lines.join("\n") : "Menunggu output...";
  liveLogs.textContent = text;
  liveLogs.scrollTop = liveLogs.scrollHeight;
  folioLiveTail.textContent = lines.slice(-16).join("\n");
  folioLiveTail.scrollTop = folioLiveTail.scrollHeight;
}

function setSelectedFile(file) {
  selectedFile = file || null;
  fileLabel.textContent = selectedFile
    ? `${selectedFile.name} (${Math.max(1, Math.round(selectedFile.size / 1024))} KB)`
    : "Pilih atau seret berkas ke sini";
}

ttsRateInput.addEventListener("input", () => {
  ttsRateValue.textContent = Number(ttsRateInput.value).toFixed(2);
});

fileInput.addEventListener("change", () => {
  setSelectedFile(fileInput.files?.[0]);
});

dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});

dropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropzone.classList.add("is-dragover");
});

dropzone.addEventListener("dragleave", () => {
  dropzone.classList.remove("is-dragover");
});

dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropzone.classList.remove("is-dragover");
  const dropped = event.dataTransfer?.files?.[0];
  if (dropped) {
    setSelectedFile(dropped);
  }
});

function splitGandulPair(item) {
  const raw = item.gandul || "";
  const sepIdx = raw.indexOf(":");
  if (sepIdx !== -1) {
    return {
      arabic: raw.slice(0, sepIdx).trim() || item.clause || "",
      javanese: raw.slice(sepIdx + 1).trim(),
    };
  }
  return {
    arabic: item.clause || "",
    javanese: raw,
  };
}

function resolveAudioUrl(page, index, audioFiles, baseAudioUrl) {
  if (!Array.isArray(audioFiles) || audioFiles.length === 0) return null;
  const exact = audioFiles.find((name) => name === `${page.image}.wav`);
  const chosen = exact || (audioFiles.length === 1 ? audioFiles[0] : audioFiles[index]);
  if (!chosen) return null;
  return `${baseAudioUrl}/${encodeURIComponent(chosen)}`;
}

function renderResults(results, audioFiles, baseAudioUrl) {
  resultState.innerHTML = "";
  if (!Array.isArray(results) || results.length === 0) {
    errorMessage.textContent = "Pipeline selesai tanpa menghasilkan halaman.";
    showView("error");
    return;
  }

  results.forEach((page, index) => {
    const article = document.createElement("article");
    article.className = "page-folio";

    const header = document.createElement("div");
    header.className = "page-header";

    const title = document.createElement("h2");
    title.className = "page-title";
    title.textContent = page.image || `Halaman ${index + 1}`;
    header.appendChild(title);

    const stats = document.createElement("div");
    stats.className = "page-stats";
    const ocrSec = Number(page.ocr_sec ?? 0).toFixed(2);
    const gandulSec = Number(page.gandul_sec ?? 0).toFixed(2);
    const totalSec = Number(page.total_sec ?? 0).toFixed(2);
    [
      `OCR ${ocrSec}s`,
      `Gandul ${gandulSec}s`,
      `Total ${totalSec}s`,
    ].forEach((text) => {
      const pill = document.createElement("span");
      pill.className = "stat-pill";
      pill.textContent = text;
      stats.appendChild(pill);
    });
    header.appendChild(stats);
    article.appendChild(header);

    const audioUrl = resolveAudioUrl(page, index, audioFiles, baseAudioUrl);
    if (audioUrl) {
      const audioBar = document.createElement("div");
      audioBar.className = "audio-bar";

      const audio = document.createElement("audio");
      audio.controls = true;
      audio.preload = "metadata";
      audio.src = audioUrl;
      audioBar.appendChild(audio);

      const download = document.createElement("a");
      download.className = "audio-download";
      download.href = audioUrl;
      download.download = `${page.image || `page_${index + 1}`}.wav`;
      download.textContent = "Unduh .wav";
      audioBar.appendChild(download);

      article.appendChild(audioBar);
    }

    const tabBar = document.createElement("div");
    tabBar.className = "tab-bar";
    tabBar.setAttribute("role", "tablist");

    const gandulTab = document.createElement("button");
    gandulTab.type = "button";
    gandulTab.className = "tab-btn";
    gandulTab.setAttribute("role", "tab");
    gandulTab.setAttribute("aria-selected", "true");
    gandulTab.textContent = "Makna Gandul";

    const ocrTab = document.createElement("button");
    ocrTab.type = "button";
    ocrTab.className = "tab-btn";
    ocrTab.setAttribute("role", "tab");
    ocrTab.setAttribute("aria-selected", "false");
    ocrTab.textContent = "Teks OCR Mentah";

    tabBar.appendChild(gandulTab);
    tabBar.appendChild(ocrTab);
    article.appendChild(tabBar);

    const gandulPanel = document.createElement("div");
    gandulPanel.className = "gandul-list";
    gandulPanel.setAttribute("role", "tabpanel");

    const translations = Array.isArray(page.translations) ? page.translations : [];
    if (translations.length === 0) {
      const emptyNote = document.createElement("p");
      emptyNote.textContent = "Tidak ada klausa makna gandul untuk halaman ini.";
      gandulPanel.appendChild(emptyNote);
    } else {
      translations.forEach((item) => {
        const pair = splitGandulPair(item);
        const card = document.createElement("div");
        card.className = "gandul-pair";

        const arabic = document.createElement("p");
        arabic.className = "arabic-matan";
        arabic.dir = "rtl";
        arabic.lang = "ar";
        arabic.textContent = pair.arabic;

        const javanese = document.createElement("p");
        javanese.className = "javanese-makna";
        javanese.textContent = pair.javanese;

        card.appendChild(arabic);
        card.appendChild(javanese);
        gandulPanel.appendChild(card);
      });
    }

    const ocrPanel = document.createElement("pre");
    ocrPanel.className = "ocr-raw";
    ocrPanel.dir = "rtl";
    ocrPanel.lang = "ar";
    ocrPanel.setAttribute("role", "tabpanel");
    ocrPanel.hidden = true;
    ocrPanel.textContent = page.ocr_text || "";

    gandulTab.addEventListener("click", () => {
      gandulTab.setAttribute("aria-selected", "true");
      ocrTab.setAttribute("aria-selected", "false");
      gandulPanel.hidden = false;
      ocrPanel.hidden = true;
    });

    ocrTab.addEventListener("click", () => {
      gandulTab.setAttribute("aria-selected", "false");
      ocrTab.setAttribute("aria-selected", "true");
      gandulPanel.hidden = true;
      ocrPanel.hidden = false;
    });

    article.appendChild(gandulPanel);
    article.appendChild(ocrPanel);
    resultState.appendChild(article);
  });

  showView("result");
}

async function loadSample() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  setStatus("running", "Memuat...");
  try {
    const res = await fetch("/api/samples");
    const data = await res.json();
    if (!res.ok || !data.available) {
      setStatus("failed", "Kosong");
      errorMessage.textContent = "Contoh Syarah Ta'lim belum tersedia di output_bulk/results.jsonl.";
      showView("error");
      return;
    }
    setStatus("completed", "Contoh Dimuat");
    updateLogs([
      `Memuat contoh bawaan dari output_bulk/results.jsonl (${data.results.length} halaman).`,
      `Berkas audio tersedia: ${data.audioFiles.join(", ") || "tidak ada"}.`,
    ]);
    renderResults(data.results, data.audioFiles, "/api/sample-audio");
  } catch (err) {
    setStatus("failed", "Gagal");
    errorMessage.textContent = err instanceof Error ? err.message : "Gagal memuat contoh.";
    showView("error");
  }
}

async function pollJob(jobId) {
  try {
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
    const job = await res.json();
    if (!res.ok) {
      throw new Error(job.error || "Gagal mengambil status job.");
    }

    updateLogs(job.logs || []);

    if (job.status === "completed") {
      clearInterval(pollTimer);
      pollTimer = null;
      runBtn.disabled = false;
      setStatus("completed", "Selesai");
      renderResults(job.results, job.audioFiles, `/api/audio/${encodeURIComponent(jobId)}`);
    } else if (job.status === "failed") {
      clearInterval(pollTimer);
      pollTimer = null;
      runBtn.disabled = false;
      setStatus("failed", "Gagal");
      errorMessage.textContent = job.error || "Pipeline gagal dijalankan.";
      showView("error");
    }
  } catch (err) {
    clearInterval(pollTimer);
    pollTimer = null;
    runBtn.disabled = false;
    setStatus("failed", "Gagal");
    errorMessage.textContent = err instanceof Error ? err.message : "Koneksi polling terputus.";
    showView("error");
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedFile) {
    setStatus("failed", "Validasi");
    errorMessage.textContent = "Pilih berkas PDF atau foto kitab terlebih dahulu sebelum menjalankan pipeline.";
    showView("error");
    return;
  }

  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  const formData = new FormData();
  formData.append("file", selectedFile);
  formData.append("pages", pagesInput.value.trim());
  formData.append("maxClauses", maxClausesInput.value || "8");
  formData.append("enableTts", String(enableTtsInput.checked));
  formData.append("ttsRate", ttsRateInput.value || "0.92");

  runBtn.disabled = true;
  setStatus("running", "Berjalan");
  updateLogs(["Mengunggah berkas dan memulai pipeline WSL2..."]);
  showView("loading");

  try {
    const res = await fetch("/api/run", {
      method: "POST",
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Gagal memulai pipeline.");
    }
    const jobId = data.jobId;
    pollTimer = setInterval(() => pollJob(jobId), 1000);
    pollJob(jobId);
  } catch (err) {
    runBtn.disabled = false;
    setStatus("failed", "Gagal");
    errorMessage.textContent = err instanceof Error ? err.message : "Gagal mengirim permintaan.";
    showView("error");
  }
});

loadSampleBtn.addEventListener("click", loadSample);
emptySampleBtn.addEventListener("click", loadSample);
errorResetBtn.addEventListener("click", () => {
  setStatus("idle", "Siap");
  showView("empty");
});
