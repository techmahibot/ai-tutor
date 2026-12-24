# AI Tutor (RAG + Images)

A small, readable AI Tutor chatbot built for `ASSIGNMENT.pdf`. Upload a chapter PDF, ask questions grounded strictly in that chapter, and view the single most relevant diagram inline with each answer.

## Tech Stack
- **Backend:** FastAPI + Uvicorn (Python 3.12)
- **PDF extraction:** `pypdf`
- **Embeddings:** `fastembed` (ONNX version of `all-MiniLM-L6-v2`)
- **Vector storage:** Local NumPy (`.npy`) + JSON files per `topicId` (no database)
- **LLM (switchable):**
  - `LLM_PROVIDER=gemini` (default) — `google-genai`, model from `LLM_MODEL` (default `gemini-3.8-flash`)
  - `LLM_PROVIDER=local` — `openai` client against any OpenAI-compatible server (`LOCAL_BASE_URL`, `LOCAL_MODEL`)
- **Frontend:** Plain HTML, CSS, and JavaScript served by FastAPI — quiet "Sound Lab" theme with light/dark mode (follows system setting by default), single typeface (`Hanken Grotesk`), pinned local assets in `static/vendor/`:
  - `lucide.min.js` (`lucide@0.469.0`)
  - `medium-zoom.min.js` (`medium-zoom@1.1.0`)
  - `thinking-orb.js` (Thinking Orbs `0.3.1`, MIT License, © 2026 [Jakub Antalik](https://github.com/Jakubantalik/thinking-orbs))
  - `hanken-grotesk-latin.woff2` / `hanken-grotesk-latin-ext.woff2` (variable font)

## Project Layout
```text
main.py            # FastAPI app, endpoints, and static file mounts
rag.py             # PDF extraction, chunking, embeddings, chunk & image search
llm.py             # Switchable Gemini / local OpenAI-compatible LLM wrapper + prompts
data/images/       # 6 Sound chapter diagrams + metadata.json (+ cached embeddings.npy)
data/topics/       # Runtime storage per uploaded PDF (gitignored)
sample/Sound.pdf   # Sample chapter PDF
static/            # index.html, style.css, app.js, vendor/ (Lucide, medium-zoom, font)
tests/test_ui.py   # Playwright end-to-end UI verification script
requirements.txt   # Python runtime dependencies
.env.example       # Environment variable template
```

## Setup and Run (Windows PowerShell)

1. **Create and activate a virtual environment:**
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```
   *(If PowerShell blocks activation scripts, run `.\.venv\Scripts\python.exe` directly instead of `python`.)*

2. **Install dependencies:**
   ```powershell
   pip install -r requirements.txt
   ```

3. **Create your environment file:**
   Copy `.env.example` into `enviroment\.env` (note the folder spelling `enviroment`) or root `.env`:
   ```powershell
   New-Item -ItemType Directory -Force enviroment | Out-Null
   Copy-Item .env.example enviroment\.env
   ```
   Then edit `enviroment\.env` for the provider you want (see below).

4. **Start the server:**
   ```powershell
   uvicorn main:app --reload
   ```

5. **Open the app:**
   - Web UI: `http://127.0.0.1:8000`
   - Health check: `http://127.0.0.1:8000/health` (shows active `provider` and `model`)
   - Upload `sample/Sound.pdf` and start asking questions.

## LLM Providers and Switching

`llm.py` loads `enviroment/.env` first and then root `.env` (`load_dotenv` does not overwrite already-set process environment variables). Any value other than `gemini` or `local` raises a `RuntimeError`.

### Option A: Gemini (`LLM_PROVIDER=gemini`, default)
Uses `google-genai` (lazy-imported only in Gemini mode) with a **30-second** HTTP timeout (`HttpOptions(timeout=30000)`) and `temperature=0.2`.

```env
LLM_PROVIDER=gemini
GEMINI_API_KEY=your_gemini_api_key_here
LLM_MODEL=gemini-3.8-flash
```
- `LLM_MODEL` defaults to `gemini-3.8-flash` if omitted.
- If `gemini-3.8-flash` returns temporary `503`/`504` demand spikes, set `LLM_MODEL=gemini-3.5-flash-lite` (or `gemini-3.1-flash-lite`).

### Option B: Local OpenAI-Compatible Server (`LLM_PROVIDER=local`)
Uses the `openai` package (lazy-imported only in local mode — Gemini is never imported or called) with:
- `base_url=LOCAL_BASE_URL`
- `model=LOCAL_MODEL`
- `api_key="local"`
- `timeout=180` seconds
- `temperature=0.2`
- `max_tokens=800`
- `reasoning_effort="none"`

```env
LLM_PROVIDER=local
LOCAL_BASE_URL=http://127.0.0.1:10100/inference/v1
LOCAL_MODEL=local:qwen4-35b-a3b-q4_k_m:7a4c23ce37d6
```

### How to Switch
Edit `LLM_PROVIDER` in `enviroment/.env`, restart `uvicorn`, and verify `GET http://127.0.0.1:8000/health`:
```json
{"status": "ok", "provider": "local", "model": "local:qwen4-35b-a3b-q4_k_m:7a4c23ce37d6"}
```

## API Endpoints
| Method & Path | Purpose |
| --- | --- |
| `GET /` | Serves `static/index.html` |
| `GET /health` | Returns `{"status": "ok", "provider": "<provider>", "model": "<model>"}` |
| `POST /upload` | Accepts a `.pdf` (`multipart/form-data` field `file`), extracts/chunks/embeds text, saves under `data/topics/<topicId>/`, returns `{"topicId", "filename", "numChunks"}` |
| `POST /chat` | Accepts `{"topicId": "...", "question": "...", "topK": 4}` (`topK` must be `3`–`5`), retrieves chunks, calls the LLM, picks at most 1 image, returns `{"answer", "sources", "image"}` |
| `GET /images/{topicId}` | Returns diagram metadata from `data/images/metadata.json` with `/images/files/<filename>` URLs (`404` if `topicId` does not exist) |
| `GET /images/files/{filename}` | Static mount serving image files from `data/images/` |

## RAG Pipeline (`rag.py`)

1. **Extraction (`extract_pages`):**
   - Reads the PDF page by page with `pypdf.PdfReader`, keeping 1-indexed page numbers.
   - Collapses whitespace (`re.sub(r"\s+", " ", text or "").strip()`) and skips empty pages.
2. **Chunking (`chunk_pages`):**
   - Word-based sliding window per page: **`chunk_words = 120`**, **`overlap_words = 25`** (step size = `95` words).
   - Chunks shorter than `20` characters are skipped.
   - Each chunk keeps `{"page": <int>, "text": <str>}`.
3. **Embedding (`embed_texts`):**
   - Model: **`all-MiniLM-L6-v2`** (`fastembed`/ONNX), lazy-loaded once via `get_model()`.
   - Encoded and L2-normalized, cast to `np.float32` (`384` dimensions).
   - Because vectors are L2-normalized, cosine similarity reduces to a NumPy dot product (`embeddings @ query_vec`).
4. **Local Storage (`save_topic`):**
   - Each upload generates an 32-character hex `topicId` (`uuid.uuid4().hex[:8]`) and writes to `data/topics/<topicId>/`:
     - `source.pdf` — uploaded PDF
     - `chunks.json` — list of `{"page", "text"}`
     - `embeddings.npy` — `float32` array of shape `(numChunks, 384)`
     - `meta.json` — `{"topicId", "filename", "numChunks"}`
5. **Retrieval (`search_chunks`):**
   - Default **`topK = 4`** (API validates `3 <= topK <= 5`).
   - Embeds the question, computes `scores = embeddings @ query_vec`, sorts descending with `np.argsort(scores)[::-1][:top_k]`, and returns each chunk's `page`, rounded `score` (4 decimals), and `text`.

## Image Retrieval Logic (`rag.py` + `main.py`)

1. `data/images/metadata.json` lists 6 diagrams (`SchoolBellVibration.png`, `CompressionAndRefraction.png`, `MusicalInstrumentsVibrationChart.png`, `ReflectionOfSound.png`, `VibrationOfRubberBand.png`, `VocalCordsDiagram.png`), each with `id`, `filename`, `title`, `keywords`, and `description`.
2. `_image_text` builds searchable text as:
   ```text
   {title}. {description} Keywords: {comma-separated keywords}
   ```
3. `get_image_embeddings` caches embeddings in `data/images/embeddings.npy` and rebuilds automatically if the cache is missing, older than `metadata.json`, or has a different row count.
4. On `POST /chat`, `main.py` checks whether the model replied with the refusal token **`NOT_IN_CHAPTER`** (after stripping surrounding whitespace/punctuation):
   - If matched, `main.py` returns the friendly message `"The uploaded chapter does not cover that topic. Please ask a question about the content in your PDF."` and **`image: null`**.
5. Otherwise, `search_best_image` computes cosine similarity as a weighted blend of the question and the first 400 characters of the answer:
   ```text
   score = 0.6 * (image_vectors @ query_vec) + 0.4 * (image_vectors @ answer_vec)
   ```
   *(If `answer` is blank, only the question similarity is used.)*
6. **Threshold:** **`min_score = 0.25`**. Only the single highest-scoring image is returned when `best_score >= 0.25`; otherwise `None` is returned.

## Exact Prompts Used (`llm.py`)

**`SYSTEM_PROMPT`:**
```text
You are a friendly, clear AI tutor helping a student understand a chapter PDF. Answer the student's question using ONLY the provided context excerpts from the chapter. Keep explanations simple, accurate, and concise. If the provided context does not contain enough information to answer the question, reply with exactly NOT_IN_CHAPTER and nothing else.
```

**`build_user_prompt(question, chunks)`:**
```text
Chapter Context:
[Excerpt 1 | Page {page}]
{text}

[Excerpt 2 | Page {page}]
{text}

Student Question: {question}

Answer clearly using only the chapter context above.
```

## Known Limitations
- **Local model speed and timeout:** On `local:qwen4-35b-a3b-q4_k_m:7a4c23ce37d6`, a 4-chunk RAG prompt took ~`35.5s` to first token and decoded at ~`1.6 tokens/s`. Concise 1–2 sentence answers finished in ~`29–57s`, while a longer open-ended answer (`328` tokens) took ~`238s`, which exceeds the `timeout=180` setting in `llm.py`.
- **Gemini model demand spikes:** `gemini-3.8-flash` (default) intermittently returned `503 UNAVAILABLE` / `504 DEADLINE_EXCEEDED` during testing; `gemini-3.5-flash-lite` responded in ~`1.3s`.
- **Text-based PDFs only:** `pypdf` cannot OCR scanned image-only PDFs; those return HTTP `400`.
- **Shared diagram catalog:** `GET /images/{topicId}` validates that `topicId` exists, but serves the same 6 bundled diagrams in `data/images/metadata.json` for every uploaded PDF.
- **Minimal Markdown rendering:** `static/app.js` safely formats paragraphs, bullet lists, and `**bold**` spans using DOM nodes (no `innerHTML`). Other Markdown syntax (headings, links, inline code) displays as plain text.
- **UI hides similarity scores:** The backend still returns `score` on `sources` and `image` for API inspection, while the UI displays deduplicated page chips (`p. 2`, `p. 3`, …) and diagram titles without showing raw similarity scores.
- **Sound-specific examples:** Example questions appear only when the uploaded file is named `Sound.pdf` (case-insensitive); other PDFs show `"Ask a question about this chapter"`.
- **First-run download & ephemeral UI state:** `all-MiniLM-L6-v2` downloads from Hugging Face Hub on first run if not already cached. Chat history is not persisted across browser refreshes, and uploaded files accumulate in `data/topics/` until deleted manually.

## Frontend UI & Verification
- **Sound Lab interface:**
  - Before upload, a ~`96px` canvas waveform sits above a single drag-and-drop PDF area (no empty chat box).
  - After upload, the waveform moves into the header (`28px`, separate row below `600px`), the dropzone collapses into a chapter bar with **Replace PDF**, and answers render as readable prose with zoomable framed diagrams (`medium-zoom`) and clickable page chips.
  - While answering, the question displays immediately with `"Reading the chapter…"` and live elapsed seconds; Send is disabled until completion.
  - Designed states cover non-PDF drops, upload errors, chat timeouts (`190s` client abort), calm refusals (`NOT_IN_CHAPTER`), and a **Retry** button on failed questions.
  - Light and dark themes follow `prefers-color-scheme` by default (with a header toggle saved in `localStorage`); dark mode uses dark text (`#0B1211`) on the accent button (`#4DB5AA`).
- **Run the Playwright test (with the server running):**
  ```powershell
  pip install playwright
  python -m playwright install chromium
  python tests/test_ui.py
  ```

## Deploying on Vercel (Hobby)

- Import this repository as a FastAPI project. Python 3.12 is pinned in `.python-version`.
- Connect a **private Vercel Blob** store to the project (Hobby quotas apply). The SDK uses its server-side environment credentials.
- Configure `GEMINI_API_KEY` as a secret in Vercel's project environment settings; set `LLM_PROVIDER=gemini` and a Gemini model your key can access.
- Vercel uses FastEmbed/ONNX to run the same all-MiniLM-L6-v2 embedding model without the oversized PyTorch/CUDA dependency bundle. The first request can download model weights into temporary cache.
- Cloud uploads are capped at 4 MB and 1,500 chunks. Only the extracted chunks, metadata and vectors are retained in private Blob; raw PDFs are not kept in cloud storage. Local runs still use NumPy and JSON files on disk and retain the original PDF.
- Treat the random topic ID like a private access token. This is a demonstration app, not an authenticated multi-user document portal. Avoid sensitive PDFs and monitor Gemini usage before sharing broadly.
