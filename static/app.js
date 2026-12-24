const CHAT_TIMEOUT_MS = 190000;
const SOUND_EXAMPLES = [
  "How do humans produce sound with vocal cords?",
  "Explain compression and rarefaction in sound waves.",
  "How does reflection of sound work?",
  "How do sitar, flute, and drum produce sound?",
];

const shell = document.getElementById("app-shell");
const themeToggle = document.getElementById("theme-toggle");
const themeColorMeta = document.getElementById("theme-color-meta");
const uploadStage = document.getElementById("upload-stage");
const dropzone = document.getElementById("dropzone");
const dropzoneTitle = document.getElementById("dropzone-title");
const dropzoneSub = document.getElementById("dropzone-sub");
const pdfInput = document.getElementById("pdf-input");
const chooseFileBtn = document.getElementById("choose-file-btn");
const uploadError = document.getElementById("upload-error");

const studyStage = document.getElementById("study-stage");
const chapterBar = document.getElementById("chapter-bar");
const chapterName = document.getElementById("chapter-name");
const chapterCount = document.getElementById("chapter-count");
const replaceBtn = document.getElementById("replace-btn");
const studyError = document.getElementById("study-error");
const examplesSection = document.getElementById("examples-section");
const examplesHeading = document.getElementById("examples-heading");
const examplesList = document.getElementById("examples-list");
const qaStream = document.getElementById("qa-stream");

const composerBar = document.getElementById("composer-bar");
const chatForm = document.getElementById("chat-form");
const questionInput = document.getElementById("question-input");
const sendBtn = document.getElementById("send-btn");

const heroCanvas = document.getElementById("wave-hero");
const headerCanvas = document.getElementById("wave-header");

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

let currentTopicId = null;
let currentFilename = "";
let activeProvider = null;
let isIndexing = false;
let isAnswering = false;
let zoomInstance = null;

async function fetchActiveProvider() {
  try {
    const res = await fetch("/health");
    if (!res.ok) return null;
    const data = await res.json();
    activeProvider = typeof data.provider === "string" ? data.provider.toLowerCase() : null;
  } catch (_) {}
  return activeProvider;
}

/* ---------------- Theme ---------------- */

function getTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function setTheme(theme, persist = false) {
  document.documentElement.dataset.theme = theme;
  themeColorMeta.content = theme === "dark" ? "#101413" : "#F7F8F7";
  const nextLabel = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  themeToggle.setAttribute("aria-label", nextLabel);
  themeToggle.title = nextLabel;

  const icon = document.createElement("i");
  icon.setAttribute("data-lucide", theme === "dark" ? "sun" : "moon");
  icon.setAttribute("aria-hidden", "true");
  themeToggle.textContent = "";
  themeToggle.appendChild(icon);
  renderIcons();

  if (persist) {
    try { localStorage.setItem("ai-tutor-theme", theme); } catch (_) {}
  }
  refreshWaveTheme();
  drawWaveStatic();
}

themeToggle.addEventListener("click", () => {
  setTheme(getTheme() === "dark" ? "light" : "dark", true);
});

systemDark.addEventListener("change", (event) => {
  let saved = null;
  try { saved = localStorage.getItem("ai-tutor-theme"); } catch (_) {}
  if (!saved) {
    setTheme(event.matches ? "dark" : "light", false);
  }
});

/* ---------------- Lucide & medium-zoom ---------------- */

function renderIcons() {
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    window.lucide.createIcons();
  }
}

function attachZoom(img) {
  if (typeof window.mediumZoom !== "function") return;
  if (!zoomInstance) {
    zoomInstance = window.mediumZoom({
      margin: 28,
      scrollOffset: 40,
      background: getComputedStyle(document.documentElement).getPropertyValue("--zoom-overlay").trim(),
    });
  }
  zoomInstance.attach(img);
}

/* ---------------- Sound Lab Waveform ---------------- */

let wavePhase = 0;
let waveEnergy = 0; // 0 = calm idle, 1 = active indexing/answering
let waveRaf = null;
let lastFrameTs = 0;
let waveStrokeColor = "#0F625B";
const canvasSizes = new WeakMap();
const IDLE_FRAME_INTERVAL_MS = 50; // ~20fps when calm idle to keep CPU near zero

function refreshWaveTheme() {
  waveStrokeColor =
    getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#0F625B";
}

function measureCanvas(canvas) {
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = rect.width;
  const h = rect.height;
  const targetW = Math.round(w * dpr);
  const targetH = Math.round(h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const size = { w, h, dpr };
  canvasSizes.set(canvas, size);
  return size;
}

function drawWaveform(canvas, energy, phase, isHero) {
  if (!canvas) return;
  const size = canvasSizes.get(canvas) || measureCanvas(canvas);
  if (!size) return;

  const { w, h, dpr } = size;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const midY = h / 2;
  const baseAmp = isHero ? h * (0.14 + 0.24 * energy) : h * (0.12 + 0.28 * energy);
  const freq = isHero ? 0.014 : 0.022;
  const step = w > 500 ? 3 : 2;

  // Secondary quiet harmonic line
  ctx.beginPath();
  ctx.strokeStyle = waveStrokeColor;
  ctx.globalAlpha = isHero ? 0.22 + 0.16 * energy : 0.2 + 0.18 * energy;
  ctx.lineWidth = isHero ? 1.25 : 1;
  for (let x = 0; x <= w; x += step) {
    const norm = x / w;
    const envelope = Math.sin(norm * Math.PI);
    const y =
      midY +
      Math.sin(x * freq * 1.6 - phase * 1.35) * baseAmp * 0.62 * envelope +
      Math.sin(x * freq * 0.7 + phase * 0.6) * baseAmp * 0.2 * envelope;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Primary clean sine trace
  ctx.beginPath();
  ctx.strokeStyle = waveStrokeColor;
  ctx.globalAlpha = isHero ? 0.72 + 0.25 * energy : 0.58 + 0.34 * energy;
  ctx.lineWidth = isHero ? 1.75 : 1.35;
  for (let x = 0; x <= w; x += step) {
    const norm = x / w;
    const envelope = Math.sin(norm * Math.PI);
    const y =
      midY +
      Math.sin(x * freq + phase) * baseAmp * envelope +
      Math.sin(x * freq * 2.3 + phase * 1.8) * baseAmp * (0.14 + 0.26 * energy) * envelope;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawWaveStatic() {
  const active = isIndexing || isAnswering ? 0.7 : 0;
  const stage = shell.dataset.stage;
  if (stage === "upload") {
    measureCanvas(heroCanvas);
    drawWaveform(heroCanvas, active, 0.8, true);
  } else {
    measureCanvas(headerCanvas);
    drawWaveform(headerCanvas, active, 0.8, false);
  }
}

function stopWaveform() {
  if (waveRaf) {
    cancelAnimationFrame(waveRaf);
    waveRaf = null;
  }
}

function tickWave(ts) {
  if (document.hidden || reducedMotion.matches) {
    waveRaf = null;
    return;
  }

  const isBusy = isIndexing || isAnswering;
  const isSettledIdle = !isBusy && waveEnergy < 0.005;
  if (isSettledIdle && ts - lastFrameTs < IDLE_FRAME_INTERVAL_MS) {
    waveRaf = requestAnimationFrame(tickWave);
    return;
  }

  const dt = lastFrameTs ? Math.min((ts - lastFrameTs) / 16.67, 4) : 1;
  lastFrameTs = ts;

  const target = isBusy ? 1 : 0;
  waveEnergy += (target - waveEnergy) * Math.min(0.08 * dt, 1);
  if (!isBusy && waveEnergy < 0.005) waveEnergy = 0;
  wavePhase += (0.02 + waveEnergy * 0.065) * dt;

  if (shell.dataset.stage === "upload") {
    drawWaveform(heroCanvas, waveEnergy, wavePhase, true);
  } else {
    drawWaveform(headerCanvas, waveEnergy, wavePhase, false);
  }

  waveRaf = requestAnimationFrame(tickWave);
}

function startWaveform() {
  stopWaveform();
  if (document.hidden) return;
  if (reducedMotion.matches) {
    drawWaveStatic();
    return;
  }
  lastFrameTs = 0;
  waveRaf = requestAnimationFrame(tickWave);
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopWaveform();
  } else {
    startWaveform();
  }
});

if (typeof ResizeObserver === "function") {
  const waveResizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      measureCanvas(entry.target);
    }
    if (reducedMotion.matches || document.hidden) drawWaveStatic();
  });
  if (heroCanvas) waveResizeObserver.observe(heroCanvas);
  if (headerCanvas) waveResizeObserver.observe(headerCanvas);
}

reducedMotion.addEventListener("change", startWaveform);
window.addEventListener("resize", () => {
  measureCanvas(shell.dataset.stage === "upload" ? heroCanvas : headerCanvas);
  if (reducedMotion.matches) drawWaveStatic();
});

/* ---------------- Helpers ---------------- */

function showInlineError(el, message) {
  el.textContent = message;
  el.classList.remove("hidden");
}

function clearInlineError(el) {
  el.textContent = "";
  el.classList.add("hidden");
}

function isPdfFile(file) {
  if (!file) return false;
  return file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf";
}

function isSoundPdf(filename) {
  const base = String(filename || "").split(/[\\/]/).pop().toLowerCase();
  return base === "sound.pdf";
}

function appendBoldInline(container, text) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*)/g);
  for (const part of parts) {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      const strong = document.createElement("strong");
      strong.textContent = part.slice(2, -2);
      container.appendChild(strong);
    } else if (part) {
      container.appendChild(document.createTextNode(part));
    }
  }
}

// Safely render paragraphs, bullet lists, and **bold** spans without innerHTML.
function renderFormattedAnswer(container, rawText) {
  const lines = String(rawText || "").split(/\r?\n/);
  let currentList = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      currentList = null;
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      if (!currentList) {
        currentList = document.createElement("ul");
        container.appendChild(currentList);
      }
      const li = document.createElement("li");
      appendBoldInline(li, bulletMatch[1]);
      currentList.appendChild(li);
    } else {
      currentList = null;
      const p = document.createElement("p");
      appendBoldInline(p, trimmed);
      container.appendChild(p);
    }
  }
}

function updateExamplesForFile(filename) {
  examplesList.textContent = "";
  if (isSoundPdf(filename)) {
    examplesHeading.textContent = "Try a Question";
    examplesHeading.classList.remove("plain-heading");
    examplesList.classList.remove("hidden");

    for (const q of SOUND_EXAMPLES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "example-btn";

      const span = document.createElement("span");
      span.textContent = q;
      btn.appendChild(span);

      const icon = document.createElement("i");
      icon.setAttribute("data-lucide", "arrow-up-right");
      icon.setAttribute("aria-hidden", "true");
      btn.appendChild(icon);

      btn.addEventListener("click", () => submitQuestion(q));
      examplesList.appendChild(btn);
    }
    renderIcons();
  } else {
    examplesHeading.textContent = "Ask a question about this chapter";
    examplesHeading.classList.add("plain-heading");
    examplesList.classList.add("hidden");
  }
}

/* ---------------- Upload Flow ---------------- */

function setUploadBusy(busy) {
  isIndexing = busy;
  chooseFileBtn.disabled = busy;
  replaceBtn.disabled = busy;
  dropzone.classList.toggle("is-busy", busy);

  if (busy) {
    dropzoneTitle.textContent = "Indexing your chapter…";
    dropzoneSub.textContent = "Extracting pages and creating embeddings locally";
  } else {
    dropzoneTitle.textContent = "Drop a chapter PDF here";
    dropzoneSub.textContent = "PDF files with selectable text only";
  }
  if (reducedMotion.matches) drawWaveStatic();
}

async function handleFileUpload(file) {
  const isInStudy = shell.dataset.stage === "study";
  const errTarget = isInStudy ? studyError : uploadError;
  clearInlineError(uploadError);
  clearInlineError(studyError);
  dropzone.classList.remove("is-invalid");

  if (!isPdfFile(file)) {
    if (!isInStudy) dropzone.classList.add("is-invalid");
    showInlineError(
      errTarget,
      "That file is not a PDF. Please drop or choose a .pdf chapter file."
    );
    return;
  }

  const formData = new FormData();
  formData.append("file", file);

  setUploadBusy(true);
  if (isInStudy) {
    chapterCount.textContent = "Indexing…";
  }

  try {
    const res = await fetch("/upload", { method: "POST", body: formData });
    let data = {};
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) {
      throw new Error(data.detail || "Upload failed. Check that the PDF contains readable text and try again.");
    }

    currentTopicId = data.topicId;
    currentFilename = data.filename || file.name;
    chapterName.textContent = currentFilename;
    chapterCount.textContent = `${data.numChunks} ${data.numChunks === 1 ? "passage" : "passages"}`;

    qaStream.textContent = "";
    examplesSection.classList.remove("hidden");
    updateExamplesForFile(currentFilename);

    shell.dataset.stage = "study";
    uploadStage.classList.add("hidden");
    studyStage.classList.remove("hidden");
    composerBar.classList.remove("hidden");
    questionInput.placeholder = `Ask a question about ${currentFilename}…`;
    questionInput.disabled = false;
    sendBtn.disabled = false;

    if (window.matchMedia("(pointer: fine)").matches) {
      questionInput.focus();
    }
    if (reducedMotion.matches) drawWaveStatic();
  } catch (err) {
    if (!isInStudy) dropzone.classList.add("is-invalid");
    if (isInStudy) {
      chapterCount.textContent = "";
    }
    showInlineError(errTarget, err.message || "Could not upload that PDF. Please try again.");
  } finally {
    setUploadBusy(false);
    pdfInput.value = "";
  }
}

chooseFileBtn.addEventListener("click", () => pdfInput.click());
replaceBtn.addEventListener("click", () => pdfInput.click());

pdfInput.addEventListener("change", () => {
  const file = pdfInput.files[0];
  if (file) handleFileUpload(file);
});

function wireDropTarget(el) {
  el.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (!isIndexing) el.classList.add("is-dragover");
  });
  el.addEventListener("dragleave", (event) => {
    if (!el.contains(event.relatedTarget)) {
      el.classList.remove("is-dragover");
    }
  });
  el.addEventListener("drop", (event) => {
    event.preventDefault();
    el.classList.remove("is-dragover");
    if (isIndexing) return;
    const file = event.dataTransfer && event.dataTransfer.files[0];
    if (file) handleFileUpload(file);
  });
}

wireDropTarget(dropzone);
wireDropTarget(chapterBar);

/* ---------------- Page Chips (no similarity scores) ---------------- */

function buildPageChips(sources) {
  if (!Array.isArray(sources) || sources.length === 0) return null;

  // Group chunks by unique page number, sorted ascending.
  const byPage = new Map();
  for (const src of sources) {
    const pageNum = src.page;
    if (!byPage.has(pageNum)) byPage.set(pageNum, []);
    byPage.get(pageNum).push(src.text);
  }
  const pages = Array.from(byPage.keys()).sort((a, b) => a - b);

  const wrap = document.createElement("div");
  wrap.className = "sources-wrap";

  const chipRow = document.createElement("div");
  chipRow.className = "page-chips";
  chipRow.setAttribute("role", "group");
  chipRow.setAttribute("aria-label", "Source pages");

  const label = document.createElement("span");
  label.className = "page-chips-label";
  label.textContent = "Sources";
  chipRow.appendChild(label);

  const excerptBox = document.createElement("div");
  excerptBox.className = "source-excerpt hidden";

  let activePage = null;

  for (const pageNum of pages) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "page-chip";
    chip.textContent = `p. ${pageNum}`;
    chip.setAttribute("aria-expanded", "false");

    chip.addEventListener("click", () => {
      const buttons = chipRow.querySelectorAll(".page-chip");
      if (activePage === pageNum) {
        activePage = null;
        chip.setAttribute("aria-expanded", "false");
        excerptBox.classList.add("hidden");
        excerptBox.textContent = "";
        return;
      }

      activePage = pageNum;
      for (const b of buttons) b.setAttribute("aria-expanded", "false");
      chip.setAttribute("aria-expanded", "true");

      excerptBox.textContent = "";
      for (const text of byPage.get(pageNum)) {
        const p = document.createElement("p");
        const snippet = text.length > 320 ? `${text.slice(0, 320)}…` : text;
        p.textContent = snippet;
        excerptBox.appendChild(p);
      }
      excerptBox.classList.remove("hidden");
    });

    chipRow.appendChild(chip);
  }

  wrap.appendChild(chipRow);
  wrap.appendChild(excerptBox);
  return wrap;
}

/* ---------------- Chat Flow ---------------- */

function setComposerBusy(busy) {
  isAnswering = busy;
  sendBtn.disabled = busy;
  questionInput.disabled = busy;
  replaceBtn.disabled = busy;
  if (reducedMotion.matches) drawWaveStatic();
}

function isRefusalAnswer(text) {
  return String(text || "").startsWith("The uploaded chapter does not cover that topic.");
}

function buildDiagramFigure(image) {
  const figure = document.createElement("figure");
  figure.className = "figure-frame";

  const mat = document.createElement("div");
  mat.className = "figure-mat";

  const img = document.createElement("img");
  img.className = "figure-image";
  img.src = image.url;
  img.alt = image.title || "Chapter diagram";
  img.loading = "lazy";
  img.decoding = "async";
  img.addEventListener("load", () => {
    if (img.naturalWidth && img.naturalHeight) {
      img.width = img.naturalWidth;
      img.height = img.naturalHeight;
    }
  });
  img.setAttribute("tabindex", "0");
  img.setAttribute("role", "button");
  img.setAttribute("aria-label", `Zoom diagram: ${image.title || "Chapter diagram"}`);
  img.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      img.click();
    }
  });
  attachZoom(img);
  mat.appendChild(img);

  const caption = document.createElement("figcaption");
  caption.className = "figure-caption";

  const title = document.createElement("span");
  title.className = "figure-title";
  title.textContent = image.title || "Diagram";
  caption.appendChild(title);

  const hint = document.createElement("span");
  hint.className = "figure-hint";
  const icon = document.createElement("i");
  icon.setAttribute("data-lucide", "zoom-in");
  icon.setAttribute("aria-hidden", "true");
  hint.appendChild(icon);
  hint.appendChild(document.createTextNode("Click to zoom"));
  caption.appendChild(hint);

  figure.appendChild(mat);
  figure.appendChild(caption);
  return figure;
}

async function submitQuestion(rawQuestion, existingTurn = null) {
  const question = String(rawQuestion || "").trim();
  if (!question || !currentTopicId || isAnswering) return;

  examplesSection.classList.add("hidden");
  clearInlineError(studyError);

  let turn = existingTurn;
  if (!turn) {
    turn = document.createElement("article");
    turn.className = "turn";

    const qEl = document.createElement("h2");
    qEl.className = "turn-question";
    qEl.textContent = question;
    turn.appendChild(qEl);

    qaStream.appendChild(turn);
  } else {
    // Clear previous error body when retrying inside the same turn
    const oldBody = turn.querySelector(".turn-body");
    if (oldBody) oldBody.remove();
  }

  const body = document.createElement("div");
  body.className = "turn-body";

  let userStopped = false;
  let timedOut = false;

  const loading = document.createElement("div");
  loading.className = "turn-loading";
  loading.setAttribute("aria-busy", "true");
  let thinkingOrb = null;
  if (typeof window.createThinkingOrb === "function") {
    try {
      // The bundled orb engine takes a target and returns a lifecycle handle.
      thinkingOrb = window.createThinkingOrb(loading, {
        displaySize: 32,
        theme: document.documentElement.dataset.theme || "dark",
      });
      thinkingOrb.element.setAttribute("aria-hidden", "true");
    } catch (_) {
      // A decorative animation must never prevent a chat request.
      loading.replaceChildren();
    }
  }
  const disposeOrb = () => {
    try { thinkingOrb?.destroy(); } catch (_) {}
    thinkingOrb = null;
  };
  const loadText = document.createElement("span");
  loadText.textContent = "Reading the chapter… 0s";
  loading.appendChild(loadText);

  const stopBtn = document.createElement("button");
  stopBtn.type = "button";
  stopBtn.className = "btn btn-ghost btn-stop";
  const stopIcon = document.createElement("i");
  stopIcon.setAttribute("data-lucide", "square");
  stopIcon.setAttribute("aria-hidden", "true");
  stopBtn.appendChild(stopIcon);
  stopBtn.appendChild(document.createTextNode("Stop"));
  loading.appendChild(stopBtn);

  body.appendChild(loading);

  turn.appendChild(body);
  renderIcons();
  turn.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });

  setComposerBusy(true);
  questionInput.value = "";

  const startMs = Date.now();
  const timerId = window.setInterval(() => {
    const secs = Math.floor((Date.now() - startMs) / 1000);
    loadText.textContent = `Reading the chapter… ${secs}s`;
  }, 1000);

  const controller = new AbortController();
  stopBtn.addEventListener("click", () => {
    userStopped = true;
    stopBtn.disabled = true;
    controller.abort();
  });

  if (activeProvider === null) {
    await fetchActiveProvider();
  }
  if (userStopped) {
    disposeOrb();
    body.textContent = "";
    const errBox = document.createElement("div");
    errBox.className = "error-state";
    errBox.setAttribute("role", "alert");
    const msg = document.createElement("p");
    msg.textContent = "Stopped waiting for the answer.";
    errBox.appendChild(msg);
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn btn-ghost";
    retryBtn.textContent = "Retry";
    retryBtn.addEventListener("click", () => submitQuestion(question, turn));
    errBox.appendChild(retryBtn);
    body.appendChild(errBox);
    window.clearInterval(timerId);
    setComposerBusy(false);
    return;
  }
  const timeoutId =
    activeProvider === "local"
      ? null
      : window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, CHAT_TIMEOUT_MS);

  try {
    const res = await fetch("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topicId: currentTopicId, question }),
      signal: controller.signal,
    });

    let data = {};
    try { data = await res.json(); } catch (_) {}

    if (!res.ok) {
      throw new Error(data.detail || "The tutor could not answer right now. Please try again.");
    }

    body.textContent = "";

    if (isRefusalAnswer(data.answer)) {
      const note = document.createElement("div");
      note.className = "refusal-note";
      const infoIcon = document.createElement("i");
      infoIcon.setAttribute("data-lucide", "info");
      infoIcon.setAttribute("aria-hidden", "true");
      note.appendChild(infoIcon);
      const p = document.createElement("span");
      p.textContent = data.answer;
      note.appendChild(p);
      body.appendChild(note);
    } else {
      const answerEl = document.createElement("div");
      answerEl.className = "turn-answer";
      renderFormattedAnswer(answerEl, data.answer);
      body.appendChild(answerEl);

      if (data.image && data.image.url) {
        body.appendChild(buildDiagramFigure(data.image));
      }

      const chips = buildPageChips(data.sources);
      if (chips) {
        body.appendChild(chips);
      }
    }
    renderIcons();
  } catch (err) {
    body.textContent = "";
    const errBox = document.createElement("div");
    errBox.className = "error-state";
    errBox.setAttribute("role", "alert");

    const msg = document.createElement("p");
    if (userStopped) {
      msg.textContent = "Stopped waiting for the answer.";
    } else if (timedOut || err.name === "AbortError") {
      msg.textContent = "This request timed out while waiting for the model. Retry the question or switch to a faster provider.";
    } else {
      msg.textContent = err.message || "Network error while asking your question. Check the server and retry.";
    }
    errBox.appendChild(msg);

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn btn-ghost";
    const retryIcon = document.createElement("i");
    retryIcon.setAttribute("data-lucide", "rotate-cw");
    retryIcon.setAttribute("aria-hidden", "true");
    retryBtn.appendChild(retryIcon);
    retryBtn.appendChild(document.createTextNode("Retry"));
    retryBtn.addEventListener("click", () => submitQuestion(question, turn));
    errBox.appendChild(retryBtn);

    body.appendChild(errBox);
    renderIcons();
  } finally {
    disposeOrb();
    window.clearInterval(timerId);
    if (timeoutId !== null) window.clearTimeout(timeoutId);
    setComposerBusy(false);
    if (window.matchMedia("(pointer: fine)").matches) {
      questionInput.focus();
    }
  }
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  submitQuestion(questionInput.value);
});

/* ---------------- Init ---------------- */

setTheme(getTheme(), false);
renderIcons();
startWaveform();
fetchActiveProvider();
