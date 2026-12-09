"""Chat persistence as JSON files (one file per chat)."""

from __future__ import annotations

import json
import re
import time
from typing import Any

from .workspace import DATA_DIR

CHAT_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
CHATS_DIR = DATA_DIR / "chats"


def valid_id(chat_id: str) -> bool:
    return bool(CHAT_ID.match(chat_id))


def _title(messages: list[dict[str, Any]]) -> str:
    for message in messages:
        if message.get("role") != "user":
            continue
        for part in message.get("parts", []):
            if part.get("type") == "text" and part.get("text", "").strip():
                text = " ".join(part["text"].split())
                return text[:80] + ("…" if len(text) > 80 else "")
    return "New chat"


def save(chat_id: str, messages: list[dict[str, Any]], **extra: Any) -> None:
    CHATS_DIR.mkdir(parents=True, exist_ok=True)
    path = CHATS_DIR / f"{chat_id}.json"
    created = time.time()
    if path.exists():
        created = json.loads(path.read_text()).get("createdAt", created)
    path.write_text(
        json.dumps(
            {
                "id": chat_id,
                "title": _title(messages),
                "createdAt": created,
                "updatedAt": time.time(),
                "messages": messages,
                **extra,
            }
        )
    )


def load(chat_id: str) -> dict[str, Any] | None:
    path = CHATS_DIR / f"{chat_id}.json"
    return json.loads(path.read_text()) if path.exists() else None


def list_chats() -> list[dict[str, Any]]:
    if not CHATS_DIR.exists():
        return []
    chats = []
    for path in CHATS_DIR.glob("*.json"):
        data = json.loads(path.read_text())
        chats.append(
            {k: data.get(k) for k in ("id", "title", "createdAt", "updatedAt")}
        )
    return sorted(chats, key=lambda c: c["updatedAt"] or 0, reverse=True)


def delete(chat_id: str) -> None:
    (CHATS_DIR / f"{chat_id}.json").unlink(missing_ok=True)
