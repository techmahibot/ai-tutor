import os
from pathlib import Path

from dotenv import load_dotenv

# Load settings from enviroment/.env first, then root .env if present.
load_dotenv(Path("enviroment/.env"))
load_dotenv(Path(".env"))

REFUSAL_TOKEN = "NOT_IN_CHAPTER"

SYSTEM_PROMPT = (
    "You are a friendly, clear AI tutor helping a student understand a chapter PDF. "
    "Answer the student's question using ONLY the provided context excerpts from the chapter. "
    "Keep explanations simple, accurate, and concise. "
    "If the provided context does not contain enough information to answer the question, "
    f"reply with exactly {REFUSAL_TOKEN} and nothing else."
)


def get_provider() -> str:
    """Read the active LLM provider from LLM_PROVIDER (gemini or local)."""
    return os.getenv("LLM_PROVIDER", "gemini").strip().lower()


def get_model_name() -> str:
    """Read the active model name for the configured provider."""
    if get_provider() == "local":
        return os.getenv("LOCAL_MODEL", "").strip()
    return os.getenv("LLM_MODEL", "gemini-3.8-flash")


def build_user_prompt(question: str, chunks: list[dict]) -> str:
    """Format retrieved chunks and the student question into a grounded prompt."""
    context_blocks = [
        f"[Excerpt {i} | Page {chunk['page']}]\n{chunk['text']}"
        for i, chunk in enumerate(chunks, start=1)
    ]
    context = "\n\n".join(context_blocks)
    return (
        f"Chapter Context:\n{context}\n\n"
        f"Student Question: {question}\n\n"
        "Answer clearly using only the chapter context above."
    )


def _generate_with_gemini(prompt: str) -> str:
    """Call Gemini API to generate a grounded answer."""
    from google import genai
    from google.genai import types

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Add it to .env or enviroment/.env."
        )

    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=30000),
    )

    response = client.models.generate_content(
        model=get_model_name(),
        contents=prompt,
        config=types.GenerateContentConfig(
            system_instruction=SYSTEM_PROMPT,
            temperature=0.2,
        ),
    )
    return (response.text or "").strip()


def _generate_with_local(prompt: str) -> str:
    """Call a local OpenAI-compatible server without touching Gemini."""
    from openai import OpenAI

    base_url = os.getenv("LOCAL_BASE_URL", "").strip()
    model = os.getenv("LOCAL_MODEL", "").strip()
    if not base_url or not model:
        raise RuntimeError(
            "LOCAL_BASE_URL and LOCAL_MODEL must be set in enviroment/.env when LLM_PROVIDER=local."
        )

    client = OpenAI(base_url=base_url, api_key="local", timeout=180)
    response = client.chat.completions.create(
        model=model,
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
        temperature=0.2,
        max_tokens=800,
        reasoning_effort="none",
    )
    return (response.choices[0].message.content or "").strip()


def generate_answer(question: str, chunks: list[dict]) -> str:
    """Generate a grounded answer using the configured LLM_PROVIDER."""
    prompt = build_user_prompt(question, chunks)
    provider = get_provider()

    if provider == "local":
        return _generate_with_local(prompt)
    if provider == "gemini":
        return _generate_with_gemini(prompt)
    raise RuntimeError(
        f"Unsupported LLM_PROVIDER: {provider!r}. Use 'gemini' or 'local'."
    )
