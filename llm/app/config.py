import os

from dotenv import load_dotenv

load_dotenv()

# 统一走 OpenAI 兼容协议，切换厂商只需要改环境变量
BASE_URL = os.getenv("LLM_BASE_URL", "https://api.deepseek.com/v1")
API_KEY = os.getenv("LLM_API_KEY", "")
MODELS = [item.strip() for item in os.getenv("LLM_MODELS", "").split(",") if item.strip()]
# 未显式配置 LLM_MODELS 时，从 /models 动态获取并缓存
MODELS_CACHE_TTL = int(os.getenv("MODELS_CACHE_TTL", "300"))
MAX_CONTEXT_CHARS = int(os.getenv("MAX_CONTEXT_CHARS", "24000"))
MOCK = os.getenv("LLM_MOCK", "0") == "1"

SYSTEM_PROMPT = os.getenv(
    "SYSTEM_PROMPT",
    "你是一个擅长内容创作与代码生成的助手。回答要结构清晰，可以使用 Markdown 的标题、列表、表格和代码块。",
)

# 给前端模型下拉用的展示名
MODEL_LABELS = {
    "deepseek-chat": "DeepSeek Chat",
    "deepseek-reasoner": "DeepSeek Reasoner",
    "qwen-plus": "Qwen Plus",
    "qwen-max": "Qwen Max",
    "gpt-4o-mini": "GPT-4o mini",
    "gpt-4o": "GPT-4o",
}