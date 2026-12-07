import type { FastifyInstance } from 'fastify';
import { fetch } from 'undici';
import { authGuard } from '../auth';
import { env } from '../env';
import { prisma } from '../prisma';
import { sendError } from '../messages';
import { createImageTurnNodes } from '../services/image';

interface ImageTurnBody {
  parentId?: string;
  prompt?: string;
  model?: string;
  size?: string;
}

export async function imageRoutes(app: FastifyInstance) {
  // 生图模型列表由 Python 网关维护，服务端只做转发
  app.get('/api/image-models', { preHandler: authGuard }, async (_req, reply) => {
    try {
      const response = await fetch(`${env.llmServiceUrl}/image-models`);
      if (!response.ok) throw new Error(`gateway ${response.status}`);
      return await response.json();
    } catch {
      return sendError(reply, 502, 'LLM_UNAVAILABLE');
    }
  });

  // 创建一次图片生成：用户提示节点 + 图片助手节点，生成由 SSE 触发
  app.post('/api/canvases/:id/images', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const userId = req.userId as string;
    const canvas = await prisma.canvas.findFirst({ where: { id, userId } });
    if (!canvas) {
      return sendError(reply, 404, 'CANVAS_NOT_FOUND');
    }

    const body = (req.body ?? {}) as ImageTurnBody;
    const prompt = (body.prompt ?? '').trim();
    if (!prompt) {
      return sendError(reply, 400, 'IMAGE_PROMPT_EMPTY');
    }
    const model = (body.model ?? '').trim();
    if (!model) {
      return sendError(reply, 400, 'IMAGE_MODEL_REQUIRED');
    }

    if (body.parentId) {
      const parent = await prisma.node.findFirst({
        where: { id: body.parentId, canvasId: id },
        select: { id: true },
      });
      if (!parent) {
        return sendError(reply, 400, 'TURN_PARENT_NOT_FOUND');
      }
    }

    const result = await createImageTurnNodes({
      canvasId: id,
      parentId: body.parentId ?? null,
      prompt,
      model,
      size: body.size,
    });
    return result;
  });
}