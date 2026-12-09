"""Per-chat workspace: a directory the agent can read and write."""

from __future__ import annotations

import os
from pathlib import Path

DATA_DIR = Path(os.environ.get("HARNESS_DATA_DIR", ".data")).resolve()

MAX_READ_CHARS = 60_000
SKIP_DIRS = {".git", "node_modules", ".venv", "__pycache__", ".harness"}


class WorkspaceError(ValueError):
    pass


class Workspace:
    def __init__(self, chat_id: str) -> None:
        self.root = (DATA_DIR / "workspaces" / chat_id).resolve()

    def ensure(self) -> Workspace:
        self.root.mkdir(parents=True, exist_ok=True)
        return self

    def path(self, relative: str) -> Path:
        """Resolve a workspace path, refusing anything outside the root."""
        target = (self.root / relative.lstrip("/")).resolve()
        if target != self.root and not target.is_relative_to(self.root):
            raise WorkspaceError(f"{relative!r} is outside the workspace")
        return target

    def rel(self, path: Path) -> str:
        return path.relative_to(self.root).as_posix()

    def files(self, under: str = ".") -> list[dict[str, object]]:
        base = self.path(under)
        if not base.exists():
            return []
        out: list[dict[str, object]] = []
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
            for name in sorted(filenames):
                p = Path(dirpath) / name
                stat = p.stat()
                out.append(
                    {
                        "path": self.rel(p),
                        "size": stat.st_size,
                        "modified": stat.st_mtime,
                    }
                )
        return out

    def tree(self) -> list[dict[str, object]]:
        """Every folder and file under the root, folders marked as such."""
        if not self.root.exists():
            return []
        out: list[dict[str, object]] = []
        for dirpath, dirnames, filenames in os.walk(self.root):
            dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
            for name in dirnames:
                p = Path(dirpath) / name
                out.append(
                    {
                        "path": self.rel(p),
                        "type": "dir",
                        "size": 0,
                        "modified": p.stat().st_mtime,
                    }
                )
            for name in sorted(filenames):
                p = Path(dirpath) / name
                stat = p.stat()
                out.append(
                    {
                        "path": self.rel(p),
                        "type": "file",
                        "size": stat.st_size,
                        "modified": stat.st_mtime,
                    }
                )
        return out

    def read(self, relative: str) -> str:
        p = self.path(relative)
        if not p.is_file():
            raise WorkspaceError(f"{relative} does not exist")
        text = p.read_text(errors="replace")
        if len(text) > MAX_READ_CHARS:
            return text[:MAX_READ_CHARS] + f"\n… truncated ({len(text)} chars)"
        return text

    def write(self, relative: str, content: str) -> Path:
        p = self.path(relative)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content)
        return p

    def write_bytes(self, relative: str, content: bytes) -> Path:
        p = self.path(relative)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
        return p

    def snapshot(self) -> dict[str, float]:
        return {str(f["path"]): float(f["modified"]) for f in self.files()}  # type: ignore[arg-type]
