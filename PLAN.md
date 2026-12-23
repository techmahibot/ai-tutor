# PLAN.md — RAG-Based AI Tutor With Images

## Goal
Build a small AI Tutor chatbot based on `ASSIGNMENT.pdf` that lets a user upload a chapter PDF, asks grounded questions using RAG, and automatically shows the single most relevant diagram inline with each answer.

> **Note from `ASSIGNMENT.pdf`:** The sample sound chapter PDF and diagram images are linked to:
> https://drive.google.com/drive/folders/1_HZemF24i2zEvP8t5M7gU0rgx8-QDtio?usp=drive_link

---

## Files

| Path | Purpose |
| --- | --- |
| `AGENTS.md` | Project rules and stack constraints |
| `PLAN.md` | This implementation plan |
| `requirements.txt` | Python dependencies (`fastapi`, `uvicorn`, `python-multipart`, `pypdf`, `sentence-transformers`, `numpy`, `google-genai`, `python-dotenv`) |
| `.env.example` | Placeholder env vars (`GEMINI_API_KEY`, `LLM_MODEL=gemini-3.8-flash`) |
| `.gitignore` | Ignores `.env`, `.venv/`, `__pycache__/`, `data/topics/`, `*.pyc`, and generated `data/images/embeddings.npy` |
| `rag.py` | PDF text extraction (`pypdf`), chunking, `all-MiniLM-L6-v2` embedding helper, NumPy + JSON save/load, cosine similarity search for chunks and images |
| `llm.py` | Thin Gemini API wrapper (`google-genai`) reading `GEMINI_API_KEY` and `LLM_MODEL` (default `gemini-3.8-flash`), plus grounded system prompt |
| `main.py` | FastAPI server with required API endpoints and static file serving |
| `data/images/metadata.json` | 4–8 diagram entries (`id`, `filename`, `title`, `keywords`, `description`) matching the assignment schema |
| `data/images/<filename>` | Diagram image files (from the assignment Drive folder) |
| `data/topics/<topicId>/` | Created at runtime per upload: `source.pdf`, `chunks.json`, `embeddings.npy`, `meta.json` |
| `static/index.html` | Simple upload UI + chat interface |
| `static/style.css` | Clean, minimal layout styles |
| `static/app.js` | Plain JS calling `/upload` and `/chat`, rendering answer text and inline image |
| `README.md` | Setup/run steps, RAG pipeline explanation, image retrieval logic, and exact prompts used |

---

## Endpoints

1. **`GET /`**
   - Serves `static/index.html` (static assets under `/static/*`).

2. **`POST /upload`**
   - Input: `multipart/form-data` with a `.pdf` file (`file`).
   - Action:
     1. Generate a `topicId` (short UUID).
     2. Save PDF to `data/topics/<topicId>/source.pdf`.
     3. Extract text page-by-page with `pypdf` and split into overlapping chunks (`~500` chars or `~100` words, with overlap, keeping page numbers).
     4. Embed chunks with `all-MiniLM-L6-v2` (L2-normalized `float32` vectors).
     5. Save `chunks.json`, `embeddings.npy`, and `meta.json` locally.
   - Output (`200 OK`):
     ```json
     { "topicId": "abc12345", "filename": "sound.pdf", "numChunks": 24 }
     ```
   - Errors: `400` if not a PDF or no extractable text.

3. **`POST /chat`**
   - Input (JSON):
     ```json
     { "topicId": "abc12345", "question": "How is sound produced?" }
     ```
   - Action:
     1. Validate `topicId` exists (else `404`).
     2. Embed `question` and retrieve top `K = 4` chunks via cosine similarity (`embeddings @ query_vec`).
     3. Send retrieved chunks + question to Gemini (`LLM_MODEL`, default `gemini-3.8-flash`) with a strict grounding prompt.
     4. Retrieve the single most relevant image by cosine similarity against pre-embedded `title + description + keywords` in `data/images/metadata.json` (only returned if score meets a minimum threshold so unrelated questions omit the image).
   - Output (`200 OK`):
     ```json
     {
       "answer": "...",
       "sources": [{ "page": 2, "score": 0.71, "text": "..." }],
       "image": {
         "id": "img_001",
         "filename": "bell.png",
         "title": "Bell Vibration",
         "description": "Bell vibration diagram",
         "url": "/images/files/bell.png",
         "score": 0.64
       }
     }
     ```
     (`image` is `null` if no diagram exceeds the similarity threshold.)

4. **`GET /images/{topicId}`**
   - Input: path param `topicId`.
   - Action: Validate `topicId` exists (else `404`), return the diagram metadata list with resolved `url` fields (`/images/files/<filename>`).
   - Output (`200 OK`): JSON list of image metadata objects.

5. **`GET /images/files/{filename}`** (via FastAPI `StaticFiles` mount on `data/images/`)
   - Serves the actual image files so the frontend renders them inline via `<img src="...">`.

---

## Build Order

Each step will be run and its output shown before moving on.

1. **Project setup**
   - Create `.venv`, `requirements.txt`, `.env.example`, `.gitignore`.
   - Install dependencies and verify imports + versions.

2. **Image assets & metadata**
   - Place the 4–8 diagram images in `data/images/` (from the assignment Drive link, once available).
   - Write `data/images/metadata.json` matching the assignment JSON schema.

3. **RAG core (`rag.py`)**
   - Implement PDF extraction, chunking, embedding (`all-MiniLM-L6-v2`), NumPy save/load, chunk search (`K = 4`), and image embedding index + top-1 search.
   - Run a quick Python smoke test against a real PDF and print extracted chunk count, top retrieved chunks, and top matched image.

4. **Gemini wrapper (`llm.py`)**
   - Implement `generate_answer(question, chunks)` using `google-genai` and env var `LLM_MODEL` (default `gemini-3.8-flash`).
   - Test with a real retrieved context and print the grounded answer (requires `GEMINI_API_KEY` in `.env`).

5. **FastAPI backend (`main.py`)**
   - Wire up `POST /upload`, `POST /chat`, `GET /images/{topicId}`, static mounts, and `GET /`.
   - Run `uvicorn` and test all three endpoints with real requests, showing responses.

6. **Frontend (`static/index.html`, `static/style.css`, `static/app.js`)**
   - Build simple PDF upload UI, chat window, inline image display, and basic error/loading states.
   - Verify in browser: upload PDF, ask questions that match diagrams and one that does not, confirm grounded answers and inline images render.

7. **Documentation (`README.md`)**
   - Document local setup/run steps, RAG pipeline, image retrieval logic, and the exact prompts used.
   - Double-check `git status` to ensure `.env`, keys, and runtime data are not committed.

---

## Open Questions Before Starting
1. Do you already have the sound chapter PDF and the 4–8 diagram images downloaded from the Google Drive link, or should we wait for you to drop them into `data/images/`?
2. Is `GEMINI_API_KEY` already set in your environment / `.env`?
