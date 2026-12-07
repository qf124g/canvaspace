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


class ImageGenerateRequest(BaseModel):
    prompt: str
    model: Optional[str] = None
    size: str = "1024x1024"
    steps: Optional[int] = None
    seed: Optional[int] = None
    negative_prompt: Optional[str] = None