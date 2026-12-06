import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { authGuard } from '../auth';
import { prisma } from '../prisma';
import { resolveTargetModels } from '../services/turns';
import { messages, sendError } from '../messages';

interface TurnBody {
  parentId?: string | null;
  prompt?: string;
  model?: string;
  // 多模型对比：2-4 个模型，每个模型生成一个助手分支
  models?: string[];
  referenceNodeIds?: string[];
  attachmentIds?: string[];
  // 生成完成后进入待人工审批状态
  requireApproval?: boolean;
}

export async function canvasRoutes(app: FastifyInstance) {
  // 历史会话列表，支持按标题搜索
  app.get('/api/canvases', { preHandler: authGuard }, async (req) => {
    const { q } = req.query as { q?: string };
    const keyword = (q ?? '').trim();
    const list = await prisma.canvas.findMany({
      where: {
        userId: req.userId as string,
        ...(keyword ? { title: { contains: keyword } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: { _count: { select: { nodes: true } } },
    });
    return list.map((item) => ({
      id: item.id,
      title: item.title,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      nodeCount: item._count.nodes,
    }));
  });

  // 新建画布
  app.post('/api/canvases', { preHandler: authGuard }, async (req) => {
    const body = (req.body ?? {}) as { title?: string };
    const canvas = await prisma.canvas.create({
      data: {
        userId: req.userId as string,
        title: body.title?.trim() || messages.CANVAS_DEFAULT_TITLE,
      },
    });
    return { canvas };
  });

  // 画布详情与全部节点
  app.get('/api/canvases/:id', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const canvas = await prisma.canvas.findFirst({
      where: { id, userId: req.userId as string },
      include: {
        nodes: {
          orderBy: { createdAt: 'asc' },
          include: { attachments: true },
        },
      },
    });
    if (!canvas) {
      return sendError(reply, 404, 'CANVAS_NOT_FOUND');
    }
    return {
      canvas: {
        id: canvas.id,
        title: canvas.title,
        shareToken: canvas.shareToken,
        createdAt: canvas.createdAt,
        updatedAt: canvas.updatedAt,
      },
      nodes: canvas.nodes,
    };
  });

  // 开启分享：已存在则复用 token
  app.post('/api/canvases/:id/share', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const canvas = await prisma.canvas.findFirst({
      where: { id, userId: req.userId as string },
    });
    if (!canvas) {
      return sendError(reply, 404, 'CANVAS_NOT_FOUND');
    }
    const token = canvas.shareToken ?? randomBytes(16).toString('hex');
    if (!canvas.shareToken) {
      await prisma.canvas.update({ where: { id }, data: { shareToken: token } });
    }
    return { token };
  });

  // 关闭分享
  app.delete('/api/canvases/:id/share', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const result = await prisma.canvas.updateMany({
      where: { id, userId: req.userId as string },
      data: { shareToken: null },
    });
    if (result.count === 0) {
      return sendError(reply, 404, 'CANVAS_NOT_FOUND');
    }
    return { ok: true };
  });

  // 公开只读详情：未登录可访问，不返回用户信息
  app.get('/api/share/:token', async (req, reply) => {
    const { token } = req.params as { token: string };
    const canvas = await prisma.canvas.findUnique({
      where: { shareToken: token },
      include: {
        nodes: {
          orderBy: { createdAt: 'asc' },
          include: { attachments: true },
        },
      },
    });
    if (!canvas) {
      return sendError(reply, 404, 'SHARE_NOT_FOUND');
    }
    return {
      canvas: {
        title: canvas.title,
        createdAt: canvas.createdAt,
        updatedAt: canvas.updatedAt,
      },
      nodes: canvas.nodes,
    };
  });

  // 修改标题
  app.patch('/api/canvases/:id', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { title?: string };
    if (!body.title?.trim()) {
      return sendError(reply, 400, 'CANVAS_TITLE_EMPTY');
    }
    const result = await prisma.canvas.updateMany({
      where: { id, userId: req.userId as string },
      data: { title: body.title.trim() },
    });
    if (result.count === 0) {
      return sendError(reply, 404, 'CANVAS_NOT_FOUND');
    }
    return { ok: true };
  });

  // 删除画布
  app.delete('/api/canvases/:id', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const result = await prisma.canvas.deleteMany({
      where: { id, userId: req.userId as string },
    });
    if (result.count === 0) {
      return sendError(reply, 404, 'CANVAS_NOT_FOUND');
    }
    return { ok: true };
  });

  // 一次发送：创建用户节点 + 助手占位节点
  app.post('/api/canvases/:id/turns', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const userId = req.userId as string;

    const canvas = await prisma.canvas.findFirst({ where: { id, userId } });
    if (!canvas) {
      return sendError(reply, 404, 'CANVAS_NOT_FOUND');
    }

    const body = (req.body ?? {}) as TurnBody;
    const prompt = (body.prompt ?? '').trim();
    const attachmentIds = body.attachmentIds ?? [];
    if (!prompt && attachmentIds.length === 0) {
      return sendError(reply, 400, 'TURN_EMPTY_CONTENT');
    }
    // 多模型对比：去重后要求 2-4 个；未开启对比时使用单个模型
    const resolvedModels = resolveTargetModels(body.model, body.models);
    if (!resolvedModels.ok) {
      return sendError(reply, 400, resolvedModels.code);
    }
    const targetModels = resolvedModels.targetModels;

    if (body.parentId) {
      const parent = await prisma.node.findFirst({
        where: { id: body.parentId, canvasId: id },
        select: { id: true },
      });
      if (!parent) {
        return sendError(reply, 400, 'TURN_PARENT_NOT_FOUND');
      }
    }

    const referenceIds = (body.referenceNodeIds ?? []).filter(Boolean);
    const validRefs = referenceIds.length
      ? await prisma.node.findMany({
          where: { id: { in: referenceIds }, canvasId: id },
          select: { id: true },
        })
      : [];

    const attachments = attachmentIds.length
      ? await prisma.attachment.findMany({
          where: { id: { in: attachmentIds }, userId, nodeId: null },
          select: { id: true },
        })
      : [];

    const created = await prisma.$transaction(async (tx) => {
      const userNode = await tx.node.create({
        data: {
          canvasId: id,
          parentId: body.parentId ?? null,
          role: 'USER',
          content: prompt,
          status: 'DONE',
          model: targetModels[0],
        },
      });

      if (attachments.length) {
        await tx.attachment.updateMany({
          where: { id: { in: attachments.map((item) => item.id) } },
          data: { nodeId: userNode.id },
        });
      }

      const assistantIds: string[] = [];
      for (const model of targetModels) {
        const assistantNode = await tx.node.create({
          data: {
            canvasId: id,
            parentId: userNode.id,
            role: 'ASSISTANT',
            content: '',
            status: 'PENDING',
            model,
            requireApproval: Boolean(body.requireApproval),
          },
        });
        assistantIds.push(assistantNode.id);

        if (validRefs.length) {
          await tx.nodeContext.createMany({
            data: validRefs.map((item) => ({ nodeId: assistantNode.id, refNodeId: item.id })),
          });
        }
      }

      return { userId: userNode.id, assistantIds };
    });

    // 首次发送时用 prompt 生成画布标题
    const title = canvas.title === messages.CANVAS_DEFAULT_TITLE && prompt ? prompt.slice(0, 40) : canvas.title;
    await prisma.canvas.update({ where: { id }, data: { title, updatedAt: new Date() } });

    const [userNode, assistantNodes] = await Promise.all([
      prisma.node.findUnique({ where: { id: created.userId }, include: { attachments: true } }),
      prisma.node.findMany({
        where: { id: { in: created.assistantIds } },
        include: { attachments: true },
      }),
    ]);

    // findMany 不保证顺序，按创建顺序返回
    const assistantById = new Map(assistantNodes.map((item) => [item.id, item]));
    const orderedAssistants = created.assistantIds
      .map((assistantId) => assistantById.get(assistantId))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    return { userNode, assistantNodes: orderedAssistants, canvasTitle: title };
  });
}