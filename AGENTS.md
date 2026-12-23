# AGENTS.md

Rules for building and modifying this project.

## Tech Stack
- **Backend:** FastAPI (Python)
- **PDF extraction:** `pypdf`
- **Embeddings:** `sentence-transformers` (`all-MiniLM-L6-v2`)
- **Vector storage:** Local NumPy (`.npy`) + JSON files (per `topicId`)
- **LLM:** Gemini API (`google-genai`), model name read from env var `LLM_MODEL` with default `gemini-3.8-flash`
- **Frontend:** Plain HTML, CSS, and JavaScript (served by FastAPI)

## Coding Rules
- Keep code small, clear, and readable enough for an intern to explain line by line.
- **No LangChain.**
- **No database** (no SQLite, Postgres, FAISS, Chroma, etc. — use NumPy + JSON files on disk).
- **No frontend framework** (no React, Vue, Vite, Tailwind build step, etc.).
- **Never hardcode or commit API keys.** Load secrets from environment variables (`.env` locally, listed in `.gitignore`; document placeholders in `.env.example`).

## Verification Rule
- After each task, run it and show the actual output.
- Never claim something works without running it first.
