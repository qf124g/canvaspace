from typing import List, Literal, Optional

from pydantic import BaseModel


class OrderMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class Reference(BaseModel):
    title: Optional[str] = None
    content: str


class GenerateRequest(BaseModel):
    model: str
    order: List[OrderMessage] = []
    references: List[Reference] = []
    prompt: str