const form = document.getElementById("pipeline-form");
const fileInput = document.getElementById("file-input");
const dropzone = document.getElementById("dropzone");
const fileLabel = document.getElementById("file-label");
const fileHint = document.getElementById("file-hint");
const filePill = document.getElementById("file-pill");
const filePillName = document.getElementById("file-pill-name");
const filePillSize = document.getElementById("file-pill-size");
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

function formatPageTitle(raw, index) {
  if (!raw) return `Halaman ${index + 1}`;
  let clean = String(raw).replace(/^[0-9a-f]{8}_/i, "");
  let pageLabel = "";
  const pageMatch = clean.match(/_p(\d+)$/i);
  if (pageMatch) {
    pageLabel = ` · Hal. ${Number(pageMatch[1])}`;
    clean = clean.slice(0, pageMatch.index);
  }
  clean = clean.replace(/^\d+_/, "").replace(/[_-]+/g, " ").trim();
  if (!clean) return `Halaman ${index + 1}`;
  const titled = clean.replace(/\b\w/g, (ch) => ch.toUpperCase());
  return `${titled}${pageLabel}`;
}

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

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "1 KB";
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function setSelectedFile(file) {
  selectedFile = file || null;
  const hasFile = Boolean(selectedFile);
  dropzone.classList.toggle("has-file", hasFile);
  fileLabel.hidden = hasFile;
  fileHint.hidden = hasFile;
  filePill.hidden = !hasFile;
  if (selectedFile) {
    filePillName.textContent = selectedFile.name;
    filePillSize.textContent = formatFileSize(selectedFile.size);
  } else {
    filePillName.textContent = "";
    filePillSize.textContent = "";
  }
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

const IRAB_MARKER_RE = /\b(?:ing\s+dalem|ing\s+atase|utawi|iku|sapa|apa|ing|saking|kelawan|keduwe|marang|hale|lamun|mangka|saktemene|satuhune|kejaba|tegese)\b/gi;

function renderGandulWithMarkers(text) {
  const fragment = document.createDocumentFragment();
  if (!text) return fragment;
  IRAB_MARKER_RE.lastIndex = 0;
  let lastIndex = 0;
  let match;
  while ((match = IRAB_MARKER_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      fragment.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const mark = document.createElement("mark");
    mark.className = "irab-mark";
    mark.textContent = match[0];
    fragment.appendChild(mark);
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    fragment.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
  return fragment;
}

async function writeToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
}

function attachCopyHandler(button, getText, idleLabel) {
  let resetTimer = null;
  button.addEventListener("click", async () => {
    const text = getText();
    if (!text) return;
    try {
      await writeToClipboard(text);
      button.textContent = "Tersalin";
      button.classList.add("is-copied");
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        button.textContent = idleLabel;
        button.classList.remove("is-copied");
      }, 1500);
    } catch {
      button.textContent = "Gagal salin";
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        button.textContent = idleLabel;
      }, 1500);
    }
  });
}

function formatPairLine(pair) {
  if (pair.arabic && pair.javanese) {
    return `${pair.arabic} : ${pair.javanese}`;
  }
  return pair.arabic || pair.javanese || "";
}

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
    title.textContent = formatPageTitle(page.image, index);
    header.appendChild(title);

    const headerMeta = document.createElement("div");
    headerMeta.className = "page-header-meta";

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
    headerMeta.appendChild(stats);

    const translations = Array.isArray(page.translations) ? page.translations : [];
    const pairs = translations.map(splitGandulPair);
    if (pairs.length > 0) {
      const copyAllBtn = document.createElement("button");
      copyAllBtn.type = "button";
      copyAllBtn.className = "btn-copy";
      copyAllBtn.textContent = "Salin Semua";
      attachCopyHandler(
        copyAllBtn,
        () => pairs.map(formatPairLine).filter(Boolean).join("\n"),
        "Salin Semua"
      );
      headerMeta.appendChild(copyAllBtn);
    }

    header.appendChild(headerMeta);
    article.appendChild(header);

    const audioUrl = resolveAudioUrl(page, index, audioFiles, baseAudioUrl);
    const audioBar = document.createElement("div");
    if (audioUrl) {
      audioBar.className = "audio-bar";

      const badge = document.createElement("span");
      badge.className = "audio-badge";
      badge.textContent = "audio/wav";
      audioBar.appendChild(badge);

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
    } else {
      audioBar.className = "audio-bar audio-bar-empty";

      const note = document.createElement("p");
      note.className = "audio-empty-note";
      note.textContent = "Audio Dual-TTS tidak tersedia untuk halaman ini (TTS dinonaktifkan atau belum dihasilkan).";
      audioBar.appendChild(note);

      const badge = document.createElement("span");
      badge.className = "audio-badge";
      badge.textContent = "audio/wav";
      audioBar.appendChild(badge);
    }
    article.appendChild(audioBar);

    const tabBar = document.createElement("div");
    tabBar.className = "tab-bar";
    tabBar.setAttribute("role", "tablist");

    const gandulTabId = `tab-gandul-${index}`;
    const ocrTabId = `tab-ocr-${index}`;
    const gandulPanelId = `panel-gandul-${index}`;
    const ocrPanelId = `panel-ocr-${index}`;

    const gandulTab = document.createElement("button");
    gandulTab.type = "button";
    gandulTab.id = gandulTabId;
    gandulTab.className = "tab-btn";
    gandulTab.setAttribute("role", "tab");
    gandulTab.setAttribute("aria-selected", "true");
    gandulTab.setAttribute("aria-controls", gandulPanelId);
    gandulTab.tabIndex = 0;
    gandulTab.textContent = "Makna Gandul";

    const ocrTab = document.createElement("button");
    ocrTab.type = "button";
    ocrTab.id = ocrTabId;
    ocrTab.className = "tab-btn";
    ocrTab.setAttribute("role", "tab");
    ocrTab.setAttribute("aria-selected", "false");
    ocrTab.setAttribute("aria-controls", ocrPanelId);
    ocrTab.tabIndex = -1;
    ocrTab.textContent = "Teks OCR Mentah";

    tabBar.appendChild(gandulTab);
    tabBar.appendChild(ocrTab);
    article.appendChild(tabBar);

    const gandulPanel = document.createElement("div");
    gandulPanel.id = gandulPanelId;
    gandulPanel.className = "gandul-list";
    gandulPanel.setAttribute("role", "tabpanel");
    gandulPanel.setAttribute("aria-labelledby", gandulTabId);

    if (pairs.length === 0) {
      const emptyNote = document.createElement("p");
      emptyNote.textContent = "Tidak ada klausa makna gandul untuk halaman ini.";
      gandulPanel.appendChild(emptyNote);
    } else {
      pairs.forEach((pair, pairIdx) => {
        const card = document.createElement("div");
        card.className = "gandul-pair";

        const arabic = document.createElement("p");
        arabic.className = "arabic-matan";
        arabic.dir = "rtl";
        arabic.lang = "ar";
        arabic.textContent = pair.arabic;

        const javanese = document.createElement("p");
        javanese.className = "javanese-makna";
        javanese.appendChild(renderGandulWithMarkers(pair.javanese));

        const footer = document.createElement("div");
        footer.className = "gandul-pair-footer";
        const clauseNum = document.createElement("span");
        clauseNum.className = "clause-num";
        clauseNum.textContent = `Klausa ${String(pairIdx + 1).padStart(2, "0")}`;
        footer.appendChild(clauseNum);
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "btn-copy btn-copy-compact";
        copyBtn.textContent = "Salin";
        attachCopyHandler(copyBtn, () => formatPairLine(pair), "Salin");
        footer.appendChild(copyBtn);

        card.appendChild(arabic);
        card.appendChild(javanese);
        card.appendChild(footer);
        gandulPanel.appendChild(card);
      });
    }

    const ocrPanel = document.createElement("pre");
    ocrPanel.id = ocrPanelId;
    ocrPanel.className = "ocr-raw";
    ocrPanel.dir = "rtl";
    ocrPanel.lang = "ar";
    ocrPanel.setAttribute("role", "tabpanel");
    ocrPanel.setAttribute("aria-labelledby", ocrTabId);
    ocrPanel.hidden = true;
    ocrPanel.textContent = page.ocr_text || "";

    function activateTab(activeTab) {
      const isGandul = activeTab === gandulTab;
      gandulTab.setAttribute("aria-selected", String(isGandul));
      ocrTab.setAttribute("aria-selected", String(!isGandul));
      gandulTab.tabIndex = isGandul ? 0 : -1;
      ocrTab.tabIndex = isGandul ? -1 : 0;
      gandulPanel.hidden = !isGandul;
      ocrPanel.hidden = isGandul;
    }

    gandulTab.addEventListener("click", () => activateTab(gandulTab));
    ocrTab.addEventListener("click", () => activateTab(ocrTab));

    tabBar.addEventListener("keydown", (event) => {
      if (event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Home" || event.key === "End") {
        event.preventDefault();
        const nextTab =
          event.key === "Home"
            ? gandulTab
            : event.key === "End"
              ? ocrTab
              : document.activeElement === gandulTab
                ? ocrTab
                : gandulTab;
        activateTab(nextTab);
        nextTab.focus();
      }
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
