from fastapi import FastAPI

from .generate import router

app = FastAPI(title="Loop Canvas LLM Service")
app.include_router(router)