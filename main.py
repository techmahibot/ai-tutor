import uuid
from io import BytesIO

from starlette.concurrency import run_in_threadpool
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from llm import REFUSAL_TOKEN, generate_answer, get_model_name, get_provider
from rag import (
    IMAGES_DIR,
    ON_VERCEL,
    rank_chunks,
    TOPICS_DIR,
    chunk_pages,
    embed_texts,
    extract_pages,
    load_image_metadata,
    save_topic,
    search_best_image,
    search_chunks,
    topic_exists,
)

STATIC_DIR = Path("static")
if not ON_VERCEL:
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    IMAGES_DIR.mkdir(parents=True, exist_ok=True)

from topic_storage import load_cloud_topic, save_cloud_topic

app = FastAPI(title="AI Tutor (RAG + Images)")


class ChatRequest(BaseModel):
    topicId: str
    question: str = Field(..., min_length=1)
    topK: int = Field(default=4, ge=3, le=5)


@app.get("/")
def serve_home():
    """Serve the plain HTML/CSS/JS frontend."""
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/health")
def health():
    """Simple health check showing the active LLM provider and model."""
    return {"status": "ok", "provider": get_provider(), "model": get_model_name()}


@app.post("/upload")
async def upload_pdf(file: UploadFile = File(...)):
    """Extract text from an uploaded PDF, embed chunks, and store locally."""
    filename = file.filename or "chapter.pdf"
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Please upload a PDF file.")

    topic_id = uuid.uuid4().hex
    pdf_bytes = await file.read()
    if ON_VERCEL and len(pdf_bytes) > 4_000_000:
        raise HTTPException(status_code=413, detail="PDF must be under 4 MB.")
    try:
        pages = await run_in_threadpool(extract_pages, BytesIO(pdf_bytes))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Could not read this PDF.") from exc
    chunks = chunk_pages(pages)
    if ON_VERCEL and len(chunks) > 1500:
        raise HTTPException(status_code=413, detail="Chapter is too long. Upload a shorter PDF.")
    if not chunks:
        raise HTTPException(
            status_code=400, detail="Could not extract any text from this PDF."
        )

    embeddings = await run_in_threadpool(embed_texts, [chunk["text"] for chunk in chunks])
    if ON_VERCEL:
        await save_cloud_topic(topic_id, filename, chunks, embeddings)
    else:
        topic_folder = TOPICS_DIR / topic_id
        topic_folder.mkdir(parents=True, exist_ok=True)
        (topic_folder / "source.pdf").write_bytes(pdf_bytes)
        save_topic(topic_id, filename, chunks, embeddings)

    return {"topicId": topic_id, "filename": filename, "numChunks": len(chunks)}


@app.post("/chat")
async def chat(request: ChatRequest):
    """Retrieve top chunks, generate a grounded answer, and pick one relevant image."""
    if ON_VERCEL:
        topic = await load_cloud_topic(request.topicId)
        if topic is None:
            raise HTTPException(status_code=404, detail="Unknown topicId. Upload a PDF first.")
        chunks = await run_in_threadpool(rank_chunks, topic[0], topic[1], request.question, request.topK)
    else:
        if not topic_exists(request.topicId):
            raise HTTPException(status_code=404, detail="Unknown topicId. Upload a PDF first.")
        chunks = await run_in_threadpool(search_chunks, request.topicId, request.question, request.topK)
    try:
        answer = await run_in_threadpool(generate_answer, request.question, chunks)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="AI provider unavailable or not configured. Please try again later.") from exc

    # Check for the exact refusal token so off-topic questions never attach a diagram.
    cleaned = answer.strip().strip("`\"'.,!*").strip()
    if cleaned == REFUSAL_TOKEN:
        answer = (
            "The uploaded chapter does not cover that topic. "
            "Please ask a question about the content in your PDF."
        )
        image = None
    else:
        image = await run_in_threadpool(search_best_image, request.question, answer)

    return {"answer": answer, "sources": chunks, "image": image}


@app.get("/images/{topic_id}")
async def get_images(topic_id: str):
    """Return diagram metadata for a valid topicId."""
    exists = (await load_cloud_topic(topic_id) is not None) if ON_VERCEL else topic_exists(topic_id)
    if not exists:
        raise HTTPException(status_code=404, detail="Unknown topicId.")
    return load_image_metadata()


app.mount("/images/files", StaticFiles(directory=IMAGES_DIR), name="image_files")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
