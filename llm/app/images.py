import html
import random
from urllib.parse import urlencode

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from openai import AsyncOpenAI

from .config import (
    DEFAULT_IMAGE_MODEL,
    DEFAULT_IMAGE_MODELS,
    IMAGE_API_KEY,
    IMAGE_BASE_URL,
    IMAGE_MOCK,
    IMAGE_MODELS,
)
from .schemas import ImageGenerateRequest

router = APIRouter()


@router.get("/image-models")
async def list_image_models():
    """返回可在画布里选择的生图模型，配置为空时使用内置默认值。"""
    return IMAGE_MODELS or DEFAULT_IMAGE_MODELS


@router.post("/images/generations")
async def generate_image(req: ImageGenerateRequest, request: Request):
    prompt = req.prompt.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="提示词不能为空")

    model = req.model or DEFAULT_IMAGE_MODEL
    seed = req.seed if req.seed is not None else random.randint(1, 2**31 - 1)

    # 本地没有图片模型密钥时，用可渲染的占位图跑通画布链路
    if IMAGE_MOCK:
        query = urlencode({"prompt": prompt, "model": model})
        url = f"{str(request.base_url).rstrip('/')}/mock-images/{seed}.svg?{query}"
        return {"images": [{"url": url}], "seed": seed, "model": model, "mock": True}

    if not IMAGE_API_KEY:
        raise HTTPException(status_code=503, detail="未配置图片模型密钥 IMAGE_API_KEY")

    try:
        client = AsyncOpenAI(base_url=IMAGE_BASE_URL, api_key=IMAGE_API_KEY)
        extra_body = {}
        if req.steps is not None:
            extra_body["num_inference_steps"] = req.steps
        if req.negative_prompt:
            extra_body["negative_prompt"] = req.negative_prompt
        result = await client.images.generate(
            model=model,
            prompt=prompt,
            size=req.size,
            n=1,
            extra_body=extra_body or None,
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"图片生成失败：{exc}") from exc

    if not result.data:
        raise HTTPException(status_code=502, detail="图片服务没有返回结果")

    item = result.data[0]
    if item.url:
        url = item.url
    elif item.b64_json:
        url = f"data:image/png;base64,{item.b64_json}"
    else:
        raise HTTPException(status_code=502, detail="图片服务没有返回可用的图片地址")

    return {"images": [{"url": url}], "seed": seed, "model": model, "mock": False}


@router.get("/mock-images/{seed}.svg")
async def mock_image(seed: int, prompt: str = "", model: str = ""):
    """生成一张带提示词的占位图，仅用于 IMAGE_MOCK=1 的本地联调。"""
    palette = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ec4899"]
    first = palette[seed % len(palette)]
    second = palette[(seed // len(palette)) % len(palette)]
    safe_prompt = html.escape(prompt[:48])
    safe_model = html.escape(model[:32])
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="{first}"/>
      <stop offset="100%" stop-color="{second}"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" fill="url(#g)"/>
  <rect x="72" y="72" width="880" height="880" rx="40" fill="rgba(15,23,42,0.28)"/>
  <text x="112" y="180" fill="#ffffff" font-family="PingFang SC, sans-serif" font-size="34" opacity="0.85">MOCK IMAGE</text>
  <text x="112" y="760" fill="#ffffff" font-family="PingFang SC, sans-serif" font-size="44" font-weight="600">{safe_prompt}</text>
  <text x="112" y="836" fill="#ffffff" font-family="PingFang SC, sans-serif" font-size="28" opacity="0.75">{safe_model}</text>
  <text x="112" y="896" fill="#ffffff" font-family="PingFang SC, sans-serif" font-size="24" opacity="0.6">seed {seed}</text>
</svg>"""
    return Response(content=svg, media_type="image/svg+xml")