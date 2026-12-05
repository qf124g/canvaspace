from typing import List

from .config import MAX_CONTEXT_CHARS, SYSTEM_PROMPT
from .schemas import GenerateRequest


def _trim_order(order: List[dict], fixed_chars: int) -> List[dict]:
    """上下文超预算时，从最老的对话开始丢弃，始终保留最近两轮。"""
    trimmed = list(order)
    total = fixed_chars + sum(len(item["content"]) for item in trimmed)
    while len(trimmed) > 2 and total > MAX_CONTEXT_CHARS:
        removed = trimmed.pop(0)
        total -= len(removed["content"])
    return trimmed


def build_messages(req: GenerateRequest) -> List[dict]:
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]

    reference_chars = 0
    if req.references:
        blocks = [
            f"### {item.title or '参考内容'}\n{item.content}"
            for item in req.references
        ]
        reference_text = "\n\n".join(blocks)
        reference_chars = len(reference_text)
        messages.append(
            {
                "role": "system",
                "content": "以下是用户引用的其他节点内容，仅作参考：\n\n" + reference_text,
            }
        )

    order = [item.model_dump() for item in req.order]
    order = _trim_order(order, reference_chars + len(req.prompt))
    messages.extend(order)
    messages.append({"role": "user", "content": req.prompt})
    return messages