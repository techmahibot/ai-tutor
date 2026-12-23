const uploadForm = document.getElementById("upload-form");
const pdfInput = document.getElementById("pdf-input");
const fileNameLabel = document.getElementById("file-name");
const uploadBtn = document.getElementById("upload-btn");
const uploadStatus = document.getElementById("upload-status");
const topicBadge = document.getElementById("topic-badge");
const chatLog = document.getElementById("chat-log");
const emptyState = document.getElementById("empty-state");
const emptyTitle = document.getElementById("empty-title");
const emptyHint = document.getElementById("empty-hint");
const chatForm = document.getElementById("chat-form");
const questionInput = document.getElementById("question-input");
const sendBtn = document.getElementById("send-btn");

let currentTopicId = null;

pdfInput.addEventListener("change", () => {
  const file = pdfInput.files[0];
  fileNameLabel.textContent = file ? file.name : "Choose a chapter PDF...";
});

function setStatus(text, isError = false) {
  uploadStatus.textContent = text;
  uploadStatus.classList.toggle("error", isError);
}

// Render simple **bold** spans safely using DOM nodes (no innerHTML).
function appendFormattedText(container, text) {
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

function appendMessage(role, text, extra = {}) {
  if (emptyState && emptyState.parentNode) {
    emptyState.remove();
  }

  const bubble = document.createElement("div");
  bubble.className = `message ${role}`;
  if (extra.isError) {
    bubble.classList.add("error");
  }
  if (extra.isLoading) {
    bubble.classList.add("loading");
    bubble.setAttribute("aria-busy", "true");
  }

  const textEl = document.createElement("div");
  textEl.className = "answer-text";
  if (role === "bot" && !extra.isError && !extra.isLoading) {
    appendFormattedText(textEl, text);
  } else {
    textEl.textContent = text;
  }
  bubble.appendChild(textEl);

  if (extra.image) {
    const figure = document.createElement("figure");
    figure.className = "diagram-card";

    const img = document.createElement("img");
    img.src = extra.image.url;
    img.alt = extra.image.title || "Relevant diagram";
    img.loading = "lazy";
    img.decoding = "async";
    figure.appendChild(img);

    const caption = document.createElement("figcaption");
    const title = document.createElement("strong");
    title.textContent = extra.image.title;
    caption.appendChild(title);
    caption.appendChild(document.createTextNode(` — ${extra.image.description}`));

    const scorePill = document.createElement("span");
    scorePill.className = "score-pill";
    scorePill.textContent = `score: ${extra.image.score}`;
    caption.appendChild(scorePill);

    figure.appendChild(caption);
    bubble.appendChild(figure);
  }

  if (extra.sources && extra.sources.length > 0) {
    const details = document.createElement("details");
    details.className = "sources";

    const summary = document.createElement("summary");
    summary.textContent = `Sources (${extra.sources.length} chunks)`;
    details.appendChild(summary);

    for (const src of extra.sources) {
      const item = document.createElement("div");
      item.className = "source-item";

      const meta = document.createElement("span");
      meta.className = "source-meta";
      meta.textContent = `Page ${src.page} (score: ${src.score}): `;
      item.appendChild(meta);

      const snippet = src.text.length > 200 ? `${src.text.slice(0, 200)}...` : src.text;
      item.appendChild(document.createTextNode(snippet));
      details.appendChild(item);
    }

    bubble.appendChild(details);
  }

  chatLog.appendChild(bubble);

  // Scroll to the top of a bot answer so text stays visible above tall diagrams.
  if (role === "bot" && !extra.isLoading) {
    const targetTop = Math.max(0, bubble.offsetTop - 12);
    chatLog.scrollTop = targetTop;
  } else {
    chatLog.scrollTop = chatLog.scrollHeight;
  }

  return bubble;
}

uploadForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = pdfInput.files[0];
  if (!file) {
    setStatus("Please choose a PDF file first.", true);
    return;
  }

  const formData = new FormData();
  formData.append("file", file);

  uploadBtn.disabled = true;
  uploadBtn.textContent = "Indexing...";
  setStatus("Extracting text and generating embeddings...");

  try {
    const res = await fetch("/upload", { method: "POST", body: formData });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.detail || "Upload failed.");
    }

    currentTopicId = data.topicId;
    topicBadge.textContent = `${data.filename} · ${data.numChunks} chunks`;
    topicBadge.classList.remove("hidden");

    let diagramNote = "";
    const imgRes = await fetch(`/images/${currentTopicId}`);
    if (imgRes.ok) {
      const images = await imgRes.json();
      diagramNote = ` · ${images.length} diagrams ready`;
    }

    setStatus(`Indexed "${data.filename}" (topicId: ${data.topicId})${diagramNote}.`);
    if (emptyTitle && emptyTitle.parentNode) {
      emptyTitle.textContent = "";
      const strong = document.createElement("strong");
      strong.textContent = `Ready! Ask a question about ${data.filename}.`;
      emptyTitle.appendChild(strong);
      emptyHint.textContent =
        "Try asking how sound is produced, human vocal cords, a vibrating bell, or reflection of sound.";
    }

    questionInput.placeholder = "Ask a question about the chapter...";
    questionInput.disabled = false;
    sendBtn.disabled = false;
    questionInput.focus();
  } catch (err) {
    setStatus(err.message, true);
  } finally {
    uploadBtn.disabled = false;
    uploadBtn.textContent = "Upload & Index";
  }
});

chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const question = questionInput.value.trim();
  if (!question || !currentTopicId) {
    return;
  }

  appendMessage("user", question);
  questionInput.value = "";
  questionInput.disabled = true;
  sendBtn.disabled = true;

  const loadingBubble = appendMessage("bot", "Thinking...", { isLoading: true });

  try {
    const res = await fetch("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topicId: currentTopicId, question }),
    });
    const data = await res.json();
    loadingBubble.remove();

    if (!res.ok) {
      throw new Error(data.detail || "Could not get an answer.");
    }

    appendMessage("bot", data.answer, {
      image: data.image,
      sources: data.sources,
    });
  } catch (err) {
    loadingBubble.remove();
    appendMessage("bot", `Error: ${err.message}`, { isError: true });
  } finally {
    questionInput.disabled = false;
    sendBtn.disabled = false;
    questionInput.focus();
  }
});
