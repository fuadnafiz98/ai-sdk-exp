import json
from typing import Any

import ai
import pytest

from harness import app as app_
from harness import config, workspace


@pytest.fixture(autouse=True)
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(workspace, "DATA_DIR", tmp_path)


INFO = config.MODELS[0]


def tool_call(name: str, **args: Any) -> ai.messages.ToolCallPart:
    return ai.messages.ToolCallPart(
        tool_call_id=f"call_{name}", tool_name=name, tool_args=json.dumps(args)
    )


async def run(request: app_.ChatRequest, model: ai.Model) -> list[dict[str, Any]]:
    chunks = []
    async for line in app_.stream_chat(request, model, INFO, "gateway"):
        payload = line.removeprefix("data: ").strip()
        if payload != "[DONE]":
            chunks.append(json.loads(payload))
    return chunks


def user(text: str) -> dict[str, Any]:
    return {"id": "u1", "role": "user", "parts": [{"type": "text", "text": text}]}


async def test_artifact_turn_streams_tool_and_metadata(tmp_path):
    call = tool_call(
        "create_artifact", title="Plan", kind="markdown", content="# Plan\n"
    )
    model = ai.testing.FakeModel(
        [
            ai.user_message("Write a plan"),
            ai.assistant_message("On it.", call),
            ai.assistant_message("Done."),
        ]
    )
    request = app_.ChatRequest(id="chat1", messages=[user("Write a plan")])

    chunks = await run(request, model)
    types = [c["type"] for c in chunks]

    assert "tool-input-start" in types
    output = next(c for c in chunks if c["type"] == "tool-output-available")
    assert output["output"]["path"] == "artifacts/plan.md"
    assert (tmp_path / "workspaces/chat1/artifacts/plan.md").read_text() == "# Plan\n"
    finish = chunks[-1]
    assert finish["type"] == "finish"
    assert finish["messageMetadata"]["model"] == INFO.key
    assert "usage" in finish["messageMetadata"]


async def test_run_command_needs_approval_then_runs():
    call = tool_call("run_command", description="Say hello", command="echo hello")
    model = ai.testing.FakeModel(
        [
            ai.user_message("Say hello"),
            ai.assistant_message(call),
            ai.assistant_message("It printed hello."),
        ]
    )
    first = await run(app_.ChatRequest(id="chat2", messages=[user("Say hello")]), model)
    # The rebuilt assistant turn is flagged as a replay on the next request.
    model = ai.testing.FakeModel(
        [
            ai.user_message("Say hello"),
            ai.assistant_message(call).model_copy(update={"replay": True}),
            ai.assistant_message("It printed hello."),
        ]
    )
    request_chunk = next(c for c in first if c["type"] == "tool-approval-request")
    assert not any(c["type"] == "tool-output-available" for c in first)

    assistant = {
        "id": "a1",
        "role": "assistant",
        "parts": [
            {"type": "step-start"},
            {
                "type": "tool-run_command",
                "toolCallId": request_chunk["toolCallId"],
                "state": "approval-responded",
                "input": {"description": "Say hello", "command": "echo hello"},
                "approval": {"id": request_chunk["approvalId"], "approved": True},
            },
        ],
    }
    second = await run(
        app_.ChatRequest(id="chat2", messages=[user("Say hello"), assistant]),
        model,
    )
    output = next(c for c in second if c["type"] == "tool-output-available")
    assert output["output"]["exit_code"] == 0
    assert output["output"]["output"].strip() == "hello"
    assert any(c.get("delta") == "It printed hello." for c in second)


async def test_auto_approve_needs_operator_opt_in(monkeypatch):
    monkeypatch.delenv("HARNESS_ALLOW_AUTO_APPROVE", raising=False)
    call = tool_call("run_command", description="Say hi", command="echo hi")
    model = ai.testing.FakeModel(
        [
            ai.user_message("Say hi"),
            ai.assistant_message(call),
            ai.assistant_message("Done."),
        ]
    )
    request = app_.ChatRequest(id="chat5", messages=[user("Say hi")], autoApprove=True)
    chunks = await run(request, model)
    assert any(c["type"] == "tool-approval-request" for c in chunks)
    assert not any(c["type"] == "tool-output-available" for c in chunks)


async def test_python_and_chart_from_uploaded_csv(tmp_path, monkeypatch):
    monkeypatch.setenv("HARNESS_ALLOW_AUTO_APPROVE", "1")
    csv = "recipe,tensile,hardness\nA,18.2,76.3\nB,16.1,77.0\n"
    py = tool_call(
        "run_python",
        description="Rank recipes",
        code=(
            "import pandas as pd\n"
            "df = pd.read_csv('uploads/data.csv')\n"
            "df.sort_values('tensile').to_csv('ranked.csv', index=False)\n"
            "print(df.tensile.max())"
        ),
    )
    chart = tool_call(
        "create_chart",
        title="A is strongest",
        chart_type="scatter",
        x_key="tensile",
        series=[{"key": "hardness"}],
        data_path="ranked.csv",
    )
    note = (
        "[Attached file saved to the workspace at uploads/data.csv "
        f"({len(csv)} bytes, text/csv).]"
    )
    model = ai.testing.FakeModel(
        [
            ai.user_message(note, "Analyse this"),
            ai.assistant_message(py),
            ai.assistant_message(chart),
            ai.assistant_message("Done."),
        ]
    )
    upload = {
        "id": "u1",
        "role": "user",
        "parts": [
            {
                "type": "file",
                "mediaType": "text/csv",
                "filename": "data.csv",
                "url": "data:text/csv;base64,"
                + __import__("base64").b64encode(csv.encode()).decode(),
            },
            {"type": "text", "text": "Analyse this"},
        ],
    }
    request = app_.ChatRequest(id="chat4", messages=[upload], autoApprove=True)
    chunks = await run(request, model)
    outputs = {
        c["toolCallId"]: c["output"]
        for c in chunks
        if c["type"] == "tool-output-available"
    }
    assert outputs["call_run_python"]["output"].strip() == "18.2"
    assert outputs["call_run_python"]["files"] == ["ranked.csv"]
    assert [row["recipe"] for row in outputs["call_create_chart"]["data"]] == [
        "B",
        "A",
    ]
    assert chunks[-1]["messageMetadata"]["durationMs"] >= 0


async def test_workspace_refuses_escape():
    ws = workspace.Workspace("chat3").ensure()
    with pytest.raises(workspace.WorkspaceError):
        ws.path("../../etc/passwd")


async def test_follow_up_replays_string_tool_results_and_drops_unfinished():
    """A second turn must accept the first turn's tool history.

    write_todos returns a plain string, and a stopped run can leave a tool
    call with no result; neither may break the next request.
    """
    history = [
        user("Plan it"),
        {
            "id": "a1",
            "role": "assistant",
            "parts": [
                {
                    "type": "tool-write_todos",
                    "toolCallId": "call_todos",
                    "state": "output-available",
                    "input": {"todos": [{"content": "Step", "status": "pending"}]},
                    "output": "Todo list updated (0/1 completed).",
                },
                {
                    "type": "tool-list_files",
                    "toolCallId": "call_list",
                    "state": "output-available",
                    "input": {"path": "."},
                    "output": [],
                },
                {
                    "type": "tool-write_file",
                    "toolCallId": "call_cut",
                    "state": "input-streaming",
                    "input": {"path": "half"},
                },
            ],
        },
        {"id": "u2", "role": "user", "parts": [{"type": "text", "text": "Next"}]},
    ]
    agent, _ = app_.build_agent(
        workspace.Workspace("chat9").ensure(),
        model=ai.testing.FakeModel([ai.user_message("x"), ai.assistant_message("y")]),
        provider="anthropic",
        web_search=False,
    )
    ui = app_.UI_MESSAGES.validate_python(app_.drop_unfinished_tools(history))
    messages, _ = ai.ui.ai_sdk.to_messages(ui, tools=agent.tools)

    results = [
        part
        for message in messages
        for part in message.parts
        if isinstance(part, ai.messages.ToolResultPart)
    ]
    assert [r.result for r in results] == ["Todo list updated (0/1 completed).", []]
    calls = [
        part.tool_call_id
        for message in messages
        for part in message.parts
        if isinstance(part, ai.messages.ToolCallPart)
    ]
    assert "call_cut" not in calls
