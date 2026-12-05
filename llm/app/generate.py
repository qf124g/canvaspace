import asyncio
import json
import time

import httpx
from fastapi import APIRouter, HTTPException, Request
from openai import AsyncOpenAI
from sse_starlette.sse import EventSourceResponse

from .config import API_KEY, BASE_URL, MOCK, MODELS, MODEL_LABELS, MODELS_CACHE_TTL
from .prompt import build_messages
from .schemas import GenerateRequest

router = APIRouter()

MOCK_TEXT = """## 本地示例输出

当前运行在 mock 模式，这段内容用于验证画布节点与流式渲染是否正确。

### 本次验证点

- 节点固定宽度，高度随内容自适应
- SSE 增量追加，结束后写入数据库
- 代码块、表格、列表都能正常渲染

### 代码示例

```javascript
// 流式追加的简化示意
function append(buffer, chunk) {
  return buffer + chunk;
}
```

### 方案对比

| 方案 | 优点 | 缺点 |
| --- | --- | --- |
| SSE | 简单、可穿透代理 | 单向通信 |
| WebSocket | 双向通信 | 实现与运维更复杂 |

生成结束后，可以在节点右上角复制 Markdown 原文。"""


def _estimate_tokens(text: str) -> int:
    # 粗略估算，仅用于展示用量
    return max(1, len(text) // 2)


# 非对话模型关键字，避免下拉里混入图像、语音、视频模型
NON_CHAT_KEYWORDS = (
    "image", "video", "audio", "tts", "asr", "realtime", "embedding", "rerank", "wan",
)

# 模型列表缓存，避免每次打开页面都请求上游
_model_cache = {"items": [], "expires_at": 0.0}


def _to_options(model_ids):
    seen = set()
    options = []
    for model_id in model_ids:
        if not model_id or model_id in seen:
            continue
        seen.add(model_id)
        if any(keyword in model_id.lower() for keyword in NON_CHAT_KEYWORDS):
            continue
        options.append({"id": model_id, "label": MODEL_LABELS.get(model_id, model_id)})
    return options


@router.get("/models")
async def list_models():
    # 显式配置了 LLM_MODELS 时以配置为准
    if MODELS:
        return _to_options(MODELS)

    now = time.time()
    if _model_cache["items"] and now < _model_cache["expires_at"]:
        return _model_cache["items"]

    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get(
                f"{BASE_URL}/models",
                headers={"Authorization": f"Bearer {API_KEY}"},
            )
        response.raise_for_status()
        payload = response.json()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"获取模型列表失败：{exc}") from exc

    items = _to_options([entry.get("id", "") for entry in payload.get("data", [])])
    _model_cache["items"] = items
    _model_cache["expires_at"] = now + MODELS_CACHE_TTL
    return items


@router.post("/generate")
async def generate(req: GenerateRequest, request: Request):
    async def event_stream():
        try:
            if MOCK:
                async for payload in _mock_stream(req, request):
                    yield payload
                return

            client = AsyncOpenAI(base_url=BASE_URL, api_key=API_KEY)
            messages = build_messages(req)
            stream = await client.chat.completions.create(
                model=req.model,
                messages=messages,
                stream=True,
            )

            full_text = []
            try:
                async for event in stream:
                    # 客户端断开（停止生成或超时）后立即结束，避免继续消耗模型调用
                    if await request.is_disconnected():
                        return
                    if not event.choices:
                        continue
                    delta = event.choices[0].delta.content
                    if not delta:
                        continue
                    full_text.append(delta)
                    yield {
                        "event": "delta",
                        "data": json.dumps({"text": delta}, ensure_ascii=False),
                    }
            finally:
                await stream.close()

            content = "".join(full_text)
            prompt_chars = sum(len(item["content"]) for item in messages)
            yield {
                "event": "usage",
                "data": json.dumps(
                    {
                        "promptTokens": _estimate_tokens(str(prompt_chars)),
                        "completionTokens": _estimate_tokens(content),
                    },
                    ensure_ascii=False,
                ),
            }
            yield {
                "event": "done",
                "data": json.dumps({"content": content}, ensure_ascii=False),
            }
        except Exception as exc:  # noqa: BLE001
            yield {
                "event": "error",
                "data": json.dumps(
                    {"code": "UPSTREAM_ERROR", "message": str(exc)},
                    ensure_ascii=False,
                ),
            }

    return EventSourceResponse(event_stream())


async def _mock_stream(req: GenerateRequest, request: Request):
    """按固定节奏输出示例内容，用于本地联调。"""
    # 控制节奏，让本地联调时能清楚看到逐段输出
    chunk_size = 4
    for index in range(0, len(MOCK_TEXT), chunk_size):
        # 客户端断开后停止输出
        if await request.is_disconnected():
            return
        chunk = MOCK_TEXT[index : index + chunk_size]
        yield {
            "event": "delta",
            "data": json.dumps({"text": chunk}, ensure_ascii=False),
        }
        await asyncio.sleep(0.05)

    yield {
        "event": "usage",
        "data": json.dumps(
            {
                "promptTokens": _estimate_tokens(req.prompt),
                "completionTokens": _estimate_tokens(MOCK_TEXT),
            },
            ensure_ascii=False,
        ),
    }
    yield {
        "event": "done",
        "data": json.dumps({"content": MOCK_TEXT}, ensure_ascii=False),
    }