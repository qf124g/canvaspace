import type { FastifyInstance } from 'fastify';
import { fetch } from 'undici';
import { authGuard } from '../auth';
import { env } from '../env';

// 模型列表由 Python 服务提供，Node 只做鉴权后的转发
export async function modelRoutes(app: FastifyInstance) {
  app.get('/api/models', { preHandler: authGuard }, async (_req, reply) => {
    try {
      const res = await fetch(`${env.llmServiceUrl}/models`);
      if (!res.ok) {
        return reply.code(502).send({ message: '模型服务不可用' });
      }
      return await res.json();
    } catch {
      return reply.code(502).send({ message: '模型服务不可用' });
    }
  });
}