"""The harness tool set, bound to one chat's workspace."""

from __future__ import annotations

import asyncio
import html
import ipaddress
import os
import re
import socket
import sys
from pathlib import Path
from typing import Annotated, Literal

import ai
import httpx
import pydantic
from pydantic import Field

from .workspace import Workspace, WorkspaceError

MAX_OUTPUT_CHARS = 20_000
ARTIFACT_EXTENSIONS = {
    "markdown": "md",
    "html": "html",
    "svg": "svg",
    "mermaid": "mmd",
    "json": "json",
    "csv": "csv",
}
SECRET_ENV = re.compile(r"KEY|TOKEN|SECRET|PASSWORD", re.IGNORECASE)
MAX_REDIRECTS = 5


async def _check_public_url(url: httpx.URL) -> str | None:
    """Refuse URLs that resolve to loopback, private or other non-public IPs.

    Stops fetch_url from reaching the backend itself, the LAN or cloud
    metadata endpoints. Set HARNESS_ALLOW_PRIVATE_FETCH=1 to turn it off.
    Returns the checked address, so the request can connect to it and not
    to whatever a second DNS lookup returns.
    """
    if url.scheme not in ("http", "https") or not url.host:
        raise ValueError("Only http(s) URLs are supported")
    if os.environ.get("HARNESS_ALLOW_PRIVATE_FETCH") == "1":
        return None
    port = url.port or (443 if url.scheme == "https" else 80)
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(
            url.host, port, type=socket.SOCK_STREAM
        )
    except socket.gaierror as exc:
        raise ValueError(f"Cannot resolve {url.host}") from exc
    for info in infos:
        address = ipaddress.ip_address(str(info[4][0]).split("%")[0])
        if not address.is_global:
            raise ValueError(
                f"Refusing to fetch {url.host}: it resolves to a non-public "
                f"address ({address})"
            )
    return str(infos[0][4][0]).split("%")[0]


class ChartSeries(pydantic.BaseModel):
    key: Annotated[str, Field(description="Column/field name holding the values")]
    label: str | None = None
    color: Annotated[
        str | None, Field(description="Optional CSS color; theme colors by default")
    ] = None


type ChartRow = dict[str, str | float | int | bool | None]


def _load_table(path: Path, limit: int = 2000) -> list[ChartRow]:
    import pandas as pd

    suffix = path.suffix.lower()
    if suffix in (".xlsx", ".xls"):
        frame = pd.read_excel(path)
    elif suffix == ".json":
        frame = pd.read_json(path)
    else:
        frame = pd.read_csv(path)
    frame = frame.head(limit).astype(object).where(frame.notna(), None)
    return frame.to_dict(orient="records")  # type: ignore[return-value]


def _safe_env() -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not SECRET_ENV.search(k)}
    env["MPLBACKEND"] = "Agg"
    return env


class Todo(pydantic.BaseModel):
    content: Annotated[str, Field(description="Imperative description of the step")]
    status: Literal["pending", "in_progress", "completed"]


def _slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:60] or "artifact"


def _clip(text: str) -> str:
    if len(text) <= MAX_OUTPUT_CHARS:
        return text
    return text[:MAX_OUTPUT_CHARS] + f"\n… truncated ({len(text)} chars)"


def _html_to_text(raw: str) -> tuple[str, str]:
    title_match = re.search(
        r"<title[^>]*>(.*?)</title>", raw, re.IGNORECASE | re.DOTALL
    )
    title = html.unescape(title_match.group(1).strip()) if title_match else ""
    raw = re.sub(
        r"<(script|style|noscript|svg)[^>]*>.*?</\1>",
        " ",
        raw,
        flags=re.IGNORECASE | re.DOTALL,
    )
    raw = re.sub(r"<(br|/p|/div|/h[1-6]|/li|/tr)[^>]*>", "\n", raw, flags=re.IGNORECASE)
    text = html.unescape(re.sub(r"<[^>]+>", " ", raw))
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text)
    return title, text.strip()


def build_tools(
    ws: Workspace, *, model: ai.Model, auto_approve: bool = False
) -> list[ai.AgentTool]:
    """Create tools whose file access is scoped to ``ws``."""

    @ai.tool
    async def write_todos(
        todos: Annotated[
            list[Todo],
            Field(description="The full, updated todo list. Replaces the old one."),
        ],
    ) -> str:
        """Plan and track multi-step work.

        Call this at the start of any task with 3+ steps, and again whenever a
        step starts or finishes. Keep exactly one step in_progress at a time.
        """
        done = sum(t.status == "completed" for t in todos)
        return f"Todo list updated ({done}/{len(todos)} completed)."

    @ai.tool
    async def create_artifact(
        title: Annotated[str, Field(description="Short human title")],
        kind: Annotated[
            Literal["markdown", "html", "code", "svg", "mermaid", "json", "csv"],
            Field(
                description=(
                    "markdown for documents and reports, html for a "
                    "self-contained web page, code for a source file, svg for "
                    "a vector image, mermaid for a diagram"
                )
            ),
        ],
        content: Annotated[str, Field(description="The complete artifact content")],
        language: Annotated[
            str | None,
            Field(description="Language for kind=code, e.g. python, tsx"),
        ] = None,
        filename: Annotated[
            str | None,
            Field(description="Optional file name; derived from title if omitted"),
        ] = None,
    ) -> dict[str, object]:
        """Create a standalone artifact the user can view, copy and download.

        Use it for documents, reports, specs, web pages, diagrams and any code
        longer than a short snippet. The artifact is saved in the workspace
        under artifacts/.
        """
        ext = (
            ARTIFACT_EXTENSIONS.get(kind)
            if kind != "code"
            else (language or "txt").split()[0]
        )
        name = filename or f"{_slug(title)}.{ext}"
        path = ws.write(f"artifacts/{name}", content)
        return {
            "path": ws.rel(path),
            "title": title,
            "kind": kind,
            "language": language,
            "bytes": len(content.encode()),
        }

    @ai.tool
    async def update_artifact(
        path: Annotated[str, Field(description="Path returned by create_artifact")],
        content: Annotated[str, Field(description="The complete new content")],
        title: str | None = None,
    ) -> dict[str, object]:
        """Replace the content of an existing artifact with a new version."""
        p = ws.path(path)
        if not p.is_file():
            raise WorkspaceError(f"{path} does not exist")
        ws.write(path, content)
        return {"path": path, "title": title, "bytes": len(content.encode())}

    @ai.tool
    async def list_files(path: str = ".") -> list[dict[str, object]]:
        """List files in the workspace, recursively."""
        return ws.files(path)

    @ai.tool
    async def read_file(path: str) -> str:
        """Read a text file from the workspace."""
        return ws.read(path)

    @ai.tool
    async def write_file(path: str, content: str) -> dict[str, object]:
        """Create or overwrite a file in the workspace."""
        p = ws.write(path, content)
        return {"path": ws.rel(p), "bytes": len(content.encode())}

    @ai.tool
    async def edit_file(
        path: str,
        old_string: Annotated[str, Field(description="Exact text to replace")],
        new_string: str,
        replace_all: bool = False,
    ) -> dict[str, object]:
        """Replace exact text in a workspace file.

        old_string must match exactly once unless replace_all is true.
        """
        text = ws.read(path)
        count = text.count(old_string)
        if count == 0:
            raise WorkspaceError("old_string was not found")
        if count > 1 and not replace_all:
            raise WorkspaceError(f"old_string matches {count} times")
        ws.write(path, text.replace(old_string, new_string))
        return {"path": path, "replacements": count if replace_all else 1}

    @ai.tool
    async def search_files(
        pattern: Annotated[str, Field(description="Python regular expression")],
        path: str = ".",
    ) -> list[dict[str, object]]:
        """Search workspace files for a regex and return matching lines."""
        regex = re.compile(pattern)
        matches: list[dict[str, object]] = []
        for entry in ws.files(path):
            rel = str(entry["path"])
            try:
                lines = ws.path(rel).read_text().splitlines()
            except UnicodeDecodeError:
                continue
            for number, line in enumerate(lines, 1):
                if regex.search(line):
                    matches.append({"path": rel, "line": number, "text": line[:300]})
                    if len(matches) >= 100:
                        return matches
        return matches

    @ai.tool(require_approval=not auto_approve)
    async def run_command(
        description: Annotated[
            str, Field(description="3-7 word label of what this step does")
        ],
        command: Annotated[str, Field(description="Shell command to run")],
        timeout_seconds: Annotated[int, Field(ge=1, le=300)] = 60,
    ) -> dict[str, object]:
        """Run a shell command in the workspace directory.

        Use it to run scripts, convert files, or check work. The user must
        approve every command.
        """
        proc = await asyncio.create_subprocess_shell(
            command,
            cwd=ws.root,
            env=_safe_env(),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        try:
            stdout, _ = await asyncio.wait_for(
                proc.communicate(), timeout=timeout_seconds
            )
        except TimeoutError:
            proc.kill()
            await proc.wait()
            return {
                "command": command,
                "exit_code": None,
                "output": f"Timed out after {timeout_seconds}s",
            }
        return {
            "command": command,
            "exit_code": proc.returncode,
            "output": _clip(stdout.decode(errors="replace")),
        }

    @ai.tool(require_approval=not auto_approve)
    async def run_python(
        description: Annotated[
            str, Field(description="3-7 word label of what this step does")
        ],
        code: Annotated[str, Field(description="A complete Python script")],
        timeout_seconds: Annotated[int, Field(ge=1, le=600)] = 120,
    ) -> dict[str, object]:
        """Run a Python script in the workspace directory and return its output.

        Use it for data analysis, statistics, optimisation, file conversion
        and generating CSV/JSON outputs. pandas, numpy, scipy, scikit-learn
        and openpyxl are installed. Print results you need to see; write data
        files (e.g. CSV) to the workspace so the user can download them.
        """
        before = ws.snapshot()
        script = ws.write(".harness/last_run.py", code)
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            str(script),
            cwd=ws.root,
            env=_safe_env(),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        try:
            stdout, _ = await asyncio.wait_for(
                proc.communicate(), timeout=timeout_seconds
            )
        except TimeoutError:
            proc.kill()
            await proc.wait()
            return {"exit_code": None, "output": f"Timed out after {timeout_seconds}s"}
        after = ws.snapshot()
        changed = [p for p, mtime in after.items() if before.get(p) != mtime]
        return {
            "exit_code": proc.returncode,
            "output": _clip(stdout.decode(errors="replace")),
            "files": changed,
        }

    @ai.tool
    async def create_chart(
        title: Annotated[str, Field(description="Headline stating the finding")],
        chart_type: Literal["scatter", "line", "bar", "area"],
        x_key: Annotated[str, Field(description="Field used for the x axis")],
        series: Annotated[
            list[ChartSeries], Field(description="One entry per plotted y field")
        ],
        data: Annotated[
            list[ChartRow] | None,
            Field(description="Inline rows. Omit when data_path is given."),
        ] = None,
        data_path: Annotated[
            str | None,
            Field(description="Workspace CSV/XLSX/JSON file to plot instead"),
        ] = None,
        subtitle: str | None = None,
        note: Annotated[
            str | None, Field(description="Short caveat shown beside the title")
        ] = None,
        x_label: str | None = None,
        y_label: str | None = None,
        label_key: Annotated[
            str | None, Field(description="Field naming each point, for tooltips")
        ] = None,
        highlight: Annotated[
            list[int] | None, Field(description="Row indexes to emphasise")
        ] = None,
    ) -> dict[str, object]:
        """Show an interactive chart inline in the conversation.

        Use it whenever numbers are clearer as a picture: trends, comparisons,
        trade-offs, distributions. Prefer data_path for more than ~30 rows.
        """
        rows = data or []
        if data_path:
            rows = _load_table(ws.path(data_path))
        if not rows:
            raise ValueError("No data: pass data or data_path")
        missing = [s.key for s in series if s.key not in rows[0]] + (
            [x_key] if x_key not in rows[0] else []
        )
        if missing:
            raise ValueError(f"Fields not in data: {missing}. Have: {list(rows[0])}")
        return {
            "title": title,
            "subtitle": subtitle,
            "note": note,
            "chart_type": chart_type,
            "x_key": x_key,
            "x_label": x_label,
            "y_label": y_label,
            "label_key": label_key,
            "highlight": highlight or [],
            "series": [s.model_dump() for s in series],
            "data": rows,
        }

    @ai.tool
    async def fetch_url(
        url: Annotated[str, Field(description="http(s) URL to fetch")],
    ) -> dict[str, object]:
        """Fetch a web page and return its readable text."""
        target = httpx.URL(url)
        async with httpx.AsyncClient(follow_redirects=False, timeout=20) as client:
            # Follow redirects by hand so every hop is checked.
            for _ in range(MAX_REDIRECTS + 1):
                address = await _check_public_url(target)
                headers = {"User-Agent": "agent-harness/0.1"}
                extensions = {}
                request_url = target
                if address:
                    request_url = target.copy_with(host=address)
                    headers["Host"] = target.netloc.decode()
                    extensions["sni_hostname"] = target.host
                response = await client.get(
                    request_url, headers=headers, extensions=extensions
                )
                if not response.is_redirect:
                    break
                target = target.join(response.headers["location"])
            else:
                raise ValueError(f"Too many redirects fetching {url}")
        response.raise_for_status()
        body = response.text
        if "html" in response.headers.get("content-type", ""):
            title, text = _html_to_text(body)
        else:
            title, text = "", body
        return {"url": str(target), "title": title, "content": _clip(text)}

    read_only = [list_files, read_file, search_files, fetch_url]

    @ai.tool
    async def delegate_task(
        description: Annotated[
            str, Field(description="3-6 word summary shown to the user")
        ],
        prompt: Annotated[
            str,
            Field(description="Full, self-contained instructions for the subagent"),
        ],
    ) -> ai.SubAgentTool:
        """Hand a self-contained research or reading task to a subagent.

        The subagent can list, read and search workspace files and fetch web
        pages, but cannot change anything. It returns a written report. Use it
        to keep long investigations out of the main conversation.
        """
        subagent = ai.Agent(tools=read_only)
        messages = [
            ai.system_message(
                "You are a focused research subagent. Complete the task using "
                "your tools, then reply with a concise, well-structured report "
                "in markdown. Cite URLs you relied on."
            ),
            ai.user_message(prompt),
        ]
        async with subagent.run(model, messages) as stream:
            async for event in stream:
                yield event

    return [
        write_todos,
        create_artifact,
        update_artifact,
        list_files,
        read_file,
        write_file,
        edit_file,
        search_files,
        run_command,
        run_python,
        create_chart,
        fetch_url,
        delegate_task,
    ]
