from fastapi import FastAPI

from .generate import router
from .images import router as images_router

app = FastAPI(title="Loop Canvas LLM Service")
app.include_router(router)
app.include_router(images_router)