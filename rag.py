import json
import os
import tempfile
import re
from pathlib import Path

import numpy as np
from pypdf import PdfReader

TOPICS_DIR = Path("data/topics")
IMAGES_DIR = Path("data/images")
IMAGE_METADATA_PATH = IMAGES_DIR / "metadata.json"
IMAGE_EMBEDDINGS_PATH = IMAGES_DIR / "embeddings-fastembed.npy"
EMBEDDING_MODEL = "sentence-transformers/all-MiniLM-L6-v2"
ON_VERCEL = os.getenv("VERCEL") == "1"
if ON_VERCEL:
    # Hugging Face's Xet downloader also keeps its own cache outside FastEmbed.
    os.environ.setdefault("HF_HOME", "/tmp/huggingface")
    os.environ.setdefault("HF_XET_CACHE", "/tmp/huggingface/xet")
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

_model = None


def get_model():
    """Load the sentence-transformer model once and reuse it."""
    global _model
    if _model is None:
        from fastembed import TextEmbedding

        _model = TextEmbedding(EMBEDDING_MODEL, cache_dir=os.path.join(tempfile.gettempdir(), "ai-tutor-models"), threads=1)
    return _model


def _clean_text(text: str) -> str:
    """Collapse extra whitespace so chunks read cleanly."""
    return re.sub(r"\s+", " ", text or "").strip()


def extract_pages(pdf_path) -> list[dict]:
    """Extract text page by page from a PDF using pypdf."""
    reader = PdfReader(str(pdf_path) if isinstance(pdf_path, Path) else pdf_path)
    pages = []
    for index, page in enumerate(reader.pages, start=1):
        text = _clean_text(page.extract_text())
        if text:
            pages.append({"page": index, "text": text})
    return pages


def chunk_pages(
    pages: list[dict], chunk_words: int = 120, overlap_words: int = 25
) -> list[dict]:
    """Split each page into overlapping word chunks with page numbers."""
    chunks = []
    step = chunk_words - overlap_words
    for page_info in pages:
        words = page_info["text"].split()
        for start in range(0, len(words), step):
            piece = " ".join(words[start : start + chunk_words])
            if len(piece) >= 20:
                chunks.append({"page": page_info["page"], "text": piece})
            if start + chunk_words >= len(words):
                break
    return chunks


def embed_texts(texts: list[str]) -> np.ndarray:
    """Create L2-normalized float32 embeddings so dot product equals cosine similarity."""
    model = get_model()
    vectors = np.asarray(list(model.embed(texts)), dtype=np.float32)
    return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-12)


def _topic_dir(topic_id: str) -> Path:
    """Validate topicId and return its storage folder."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", topic_id):
        raise ValueError("Invalid topicId")
    return TOPICS_DIR / topic_id


def topic_exists(topic_id: str) -> bool:
    """Check whether a processed topic exists on disk."""
    try:
        folder = _topic_dir(topic_id)
    except ValueError:
        return False
    return (folder / "chunks.json").exists() and (folder / "embeddings.npy").exists()


def save_topic(
    topic_id: str, filename: str, chunks: list[dict], embeddings: np.ndarray
) -> None:
    """Save extracted chunks, embeddings (.npy), and basic metadata for a topic."""
    folder = _topic_dir(topic_id)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "chunks.json").write_text(json.dumps(chunks, indent=2), encoding="utf-8")
    np.save(folder / "embeddings.npy", embeddings)
    meta = {"topicId": topic_id, "filename": filename, "numChunks": len(chunks)}
    (folder / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")


def search_chunks(topic_id: str, query: str, top_k: int = 4) -> list[dict]:
    """Return the top_k most similar chunks for a user question."""
    folder = _topic_dir(topic_id)
    chunks = json.loads((folder / "chunks.json").read_text(encoding="utf-8"))
    embeddings = np.load(folder / "embeddings.npy")

    return rank_chunks(chunks, embeddings, query, top_k)


def rank_chunks(chunks: list[dict], embeddings: np.ndarray, query: str, top_k: int = 4) -> list[dict]:
    """Rank stored chunks independently of the storage backend."""
    query_vec = embed_texts([query])[0]
    scores = embeddings @ query_vec
    top_indices = np.argsort(scores)[::-1][:top_k]

    results = []
    for idx in top_indices:
        chunk = chunks[int(idx)]
        results.append(
            {
                "page": chunk["page"],
                "score": round(float(scores[int(idx)]), 4),
                "text": chunk["text"],
            }
        )
    return results


def load_image_metadata() -> list[dict]:
    """Load diagram metadata JSON from data/images/metadata.json."""
    if not IMAGE_METADATA_PATH.exists():
        return []
    items = json.loads(IMAGE_METADATA_PATH.read_text(encoding="utf-8"))
    for item in items:
        item["url"] = f"/images/files/{item['filename']}"
    return items


def _image_text(item: dict) -> str:
    """Combine image title, keywords, and description into searchable text."""
    keywords = ", ".join(item.get("keywords", []))
    return f"{item['title']}. {item['description']} Keywords: {keywords}"


def get_image_embeddings(items: list[dict]) -> np.ndarray:
    """Load cached image embeddings or compute and save them when metadata changes."""
    if IMAGE_EMBEDDINGS_PATH.exists() and IMAGE_METADATA_PATH.exists():
        meta_mtime = IMAGE_METADATA_PATH.stat().st_mtime
        emb_mtime = IMAGE_EMBEDDINGS_PATH.stat().st_mtime
        if emb_mtime >= meta_mtime:
            cached = np.load(IMAGE_EMBEDDINGS_PATH)
            if cached.shape[0] == len(items):
                return cached

    texts = [_image_text(item) for item in items]
    vectors = embed_texts(texts)
    if not ON_VERCEL:
        np.save(IMAGE_EMBEDDINGS_PATH, vectors)
    return vectors


def search_best_image(
    query: str, answer: str = "", min_score: float = 0.25
) -> dict | None:
    """Find the single most relevant diagram using cosine similarity."""
    items = load_image_metadata()
    if not items:
        return None

    image_vectors = get_image_embeddings(items)
    query_vec = embed_texts([query])[0]
    scores = image_vectors @ query_vec

    # Blend in the answer embedding lightly so terms clarified by the tutor help match diagrams.
    if answer.strip():
        answer_vec = embed_texts([answer[:400]])[0]
        scores = 0.6 * scores + 0.4 * (image_vectors @ answer_vec)

    best_idx = int(np.argmax(scores))
    best_score = float(scores[best_idx])
    if best_score < min_score:
        return None

    best = dict(items[best_idx])
    best["score"] = round(best_score, 4)
    return best
