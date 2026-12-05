import type { FastifyInstance } from 'fastify';
import { authGuard } from '../auth';
import { prisma } from '../prisma';
import { summarizeUsage } from '../services/usage';

export async function usageRoutes(app: FastifyInstance) {
  // 当前用户最近用量汇总，token 为模型服务给出的估算值
  app.get('/api/usage/summary', { preHandler: authGuard }, async (req) => {
    const rows = await prisma.usage.findMany({
      where: { userId: req.userId as string },
      orderBy: { createdAt: 'asc' },
      select: { model: true, promptTokens: true, completionTokens: true, createdAt: true },
    });
    return summarizeUsage(rows);
  });
}