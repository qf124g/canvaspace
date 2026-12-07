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

# 图片生成走独立的 OpenAI 兼容服务，便于和文本模型分开配置与计费
IMAGE_BASE_URL = os.getenv("IMAGE_BASE_URL", "https://api.siliconflow.cn/v1")
IMAGE_API_KEY = os.getenv("IMAGE_API_KEY", "")
IMAGE_MOCK = os.getenv("IMAGE_MOCK", "0") == "1"


def _parse_image_models(raw: str):
    """解析 IMAGE_MODELS，支持 id 或 id:展示名 两种写法。"""
    items = []
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        if ":" in part:
            model_id, label = part.split(":", 1)
        else:
            model_id, label = part, part
        items.append({"id": model_id.strip(), "label": label.strip()})
    return items


IMAGE_MODELS = _parse_image_models(os.getenv("IMAGE_MODELS", ""))
DEFAULT_IMAGE_MODELS = [
    {"id": "black-forest-labs/FLUX.1-schnell", "label": "FLUX.1 schnell"},
    {"id": "black-forest-labs/FLUX.1-dev", "label": "FLUX.1 dev"},
]
DEFAULT_IMAGE_MODEL = DEFAULT_IMAGE_MODELS[0]["id"]

# 给前端模型下拉用的展示名
MODEL_LABELS = {
    "deepseek-chat": "DeepSeek Chat",
    "deepseek-reasoner": "DeepSeek Reasoner",
    "qwen-plus": "Qwen Plus",
    "qwen-max": "Qwen Max",
    "gpt-4o-mini": "GPT-4o mini",
    "gpt-4o": "GPT-4o",
}