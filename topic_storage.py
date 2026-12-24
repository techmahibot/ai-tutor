"""Private Vercel Blob storage for chapter chunks and vectors."""
import json
import re
from io import BytesIO

import numpy as np


def topic_path(topic_id: str) -> str | None:
    # The random identifier acts as a bearer capability; don't expose topic listings.
    if not re.fullmatch(r"[a-f0-9]{32}", topic_id):
        return None
    return f"topics/{topic_id}.npz"


async def save_cloud_topic(topic_id, filename, chunks, embeddings):
    from vercel import blob

    path = topic_path(topic_id)
    if path is None:
        raise ValueError("Invalid topicId")
    buffer = BytesIO()
    np.savez_compressed(
        buffer,
        chunks=json.dumps(chunks),
        embeddings=embeddings,
        filename=filename,
    )
    await blob.put_blob(path, buffer.getvalue(), access="private",
                        content_type="application/octet-stream")


async def load_cloud_topic(topic_id):
    from vercel import blob

    path = topic_path(topic_id)
    if path is None:
        return None
    try:
        result = await blob.get_blob(path, access="private")
    except blob.BlobNotFoundError:
        return None
    with np.load(BytesIO(result.body), allow_pickle=False) as data:
        return json.loads(data["chunks"].item()), data["embeddings"]
