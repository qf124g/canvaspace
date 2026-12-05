import 'dotenv/config';
import path from 'node:path';

// 服务端运行配置，统一从环境变量读取
export const env = {
  port: Number(process.env.PORT ?? 3001),
  cookieName: process.env.COOKIE_NAME ?? 'sid',
  llmServiceUrl: process.env.LLM_SERVICE_URL ?? 'http://127.0.0.1:8000',
  uploadDir: path.resolve(process.cwd(), process.env.UPLOAD_DIR ?? 'uploads'),
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  // 单次生成的超时时间，超时后中止上游请求
  generationTimeoutMs: Number(process.env.GENERATION_TIMEOUT_MS ?? 300000),
  // 每个用户同时进行的生成上限，超出的节点排队等待
  generationMaxConcurrency: Math.max(1, Number(process.env.GENERATION_MAX_CONCURRENCY) || 2),
  // 进程内所有用户合计的生成上限，保护模型服务
  generationGlobalMaxConcurrency: Math.max(1, Number(process.env.GENERATION_GLOBAL_MAX_CONCURRENCY) || 8),
};