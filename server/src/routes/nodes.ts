import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { authGuard } from '../auth';
import { env } from '../env';
import { prisma } from '../prisma';
import { joinStream, leaveStream, resetStream, stopStream, type Subscriber } from '../services/stream';
import { msg, sendError } from '../messages';

export async function nodeRoutes(app: FastifyInstance) {
  // SSE 流式输出
  app.get('/api/nodes/:id/stream', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const node = await prisma.node.findUnique({
      where: { id },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return sendError(reply, 404, 'NODE_NOT_FOUND');
    }
    if (node.role !== 'ASSISTANT') {
      return sendError(reply, 400, 'NODE_STREAM_FORBIDDEN');
    }

    // 交给原生 res 写 SSE，避免 Fastify 序列化
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const subscriber: Subscriber = {
      send: (event, data) => {
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      },
      close: () => {
        try {
          reply.raw.end();
        } catch {
          // 连接已关闭
        }
      },
    };

    // 心跳，避免长时间生成被代理断开
    const heartbeat = setInterval(() => {
      try {
        reply.raw.write(': ping\n\n');
      } catch {
        // 忽略写入失败
      }
    }, 15000);

    reply.raw.on('close', () => {
      clearInterval(heartbeat);
      leaveStream(id, subscriber);
    });

    try {
      await joinStream(id, subscriber);
    } catch (error) {
      const message = error instanceof Error ? error.message : msg('GENERATE_FAILED');
      subscriber.send('error', { code: 'STREAM_FAILED', message });
      subscriber.close();
    }
  });

  // 重新生成助手节点：清空内容并回到待生成状态
  app.post('/api/nodes/:id/regenerate', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const node = await prisma.node.findUnique({
      where: { id },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return sendError(reply, 404, 'NODE_NOT_FOUND');
    }
    if (node.role !== 'ASSISTANT') {
      return sendError(reply, 400, 'NODE_REGENERATE_FORBIDDEN');
    }

    resetStream(id);
    // 图片节点重新生成时先移除旧图，避免旧结果与新结果同时展示
    if (node.kind === 'IMAGE') {
      const attachments = await prisma.attachment.findMany({
        where: { nodeId: id },
        select: { storageKey: true },
      });
      await prisma.attachment.deleteMany({ where: { nodeId: id } });
      for (const item of attachments) {
        await fs.promises.unlink(path.join(env.uploadDir, item.storageKey)).catch(() => undefined);
      }
    }
    const updated = await prisma.node.update({
      where: { id },
      data: { content: '', status: 'PENDING', error: null },
    });
    return { node: updated };
  });

  // 主动停止正在生成的助手节点，保留已生成的部分内容
  app.post('/api/nodes/:id/stop', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const node = await prisma.node.findUnique({
      where: { id },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return sendError(reply, 404, 'NODE_NOT_FOUND');
    }
    if (node.role !== 'ASSISTANT') {
      return sendError(reply, 400, 'NODE_STOP_FORBIDDEN');
    }
    if (!(await stopStream(id))) {
      return sendError(reply, 400, 'NODE_NO_ACTIVE_GENERATION');
    }
    return { ok: true };
  });

  // 人工审批助手节点：通过后节点完成，驳回后标记为已驳回
  app.post('/api/nodes/:id/approval', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { decision?: string; comment?: string };
    if (body.decision !== 'approve' && body.decision !== 'reject') {
      return sendError(reply, 400, 'APPROVAL_DECISION_INVALID');
    }

    const node = await prisma.node.findUnique({
      where: { id },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return sendError(reply, 404, 'NODE_NOT_FOUND');
    }
    if (node.status !== 'WAITING_APPROVAL') {
      return sendError(reply, 400, 'APPROVAL_NOT_PENDING');
    }

    const approved = body.decision === 'approve';
    const [updated, approval] = await prisma.$transaction([
      prisma.node.update({
        where: { id },
        data: { status: approved ? 'DONE' : 'REJECTED' },
      }),
      prisma.approval.upsert({
        where: { nodeId: id },
        create: {
          nodeId: id,
          status: approved ? 'APPROVED' : 'REJECTED',
          comment: body.comment?.trim() || null,
          decidedAt: new Date(),
        },
        update: {
          status: approved ? 'APPROVED' : 'REJECTED',
          comment: body.comment?.trim() || null,
          decidedAt: new Date(),
        },
      }),
    ]);

    return { node: updated, approval };
  });

  // 执行链路详情：返回本次生成的耗时、token 与上下文信息
  app.get('/api/nodes/:id/trace', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const node = await prisma.node.findUnique({
      where: { id },
      include: {
        canvas: { select: { userId: true } },
        trace: true,
        approval: true,
      },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return sendError(reply, 404, 'NODE_NOT_FOUND');
    }

    const trace = node.trace
      ? {
          ...node.trace,
          contextNodeIds: node.trace.contextNodeIds
            ? (JSON.parse(node.trace.contextNodeIds) as string[])
            : [],
        }
      : null;
    return { trace, approval: node.approval ?? null };
  });

  // 删除节点及其子树，返回实际删除的节点 id
  app.delete('/api/nodes/:id', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const node = await prisma.node.findUnique({
      where: { id },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return sendError(reply, 404, 'NODE_NOT_FOUND');
    }
    // 根节点是画布的起点，删除后整张画布无法继续使用
    if (!node.parentId) {
      return sendError(reply, 400, 'NODE_ROOT_UNDELETABLE');
    }

    const canvasNodes = await prisma.node.findMany({
      where: { canvasId: node.canvasId },
      select: { id: true, parentId: true },
    });
    const childrenMap = new Map<string, string[]>();
    for (const item of canvasNodes) {
      if (!item.parentId) continue;
      const list = childrenMap.get(item.parentId);
      if (list) list.push(item.id);
      else childrenMap.set(item.parentId, [item.id]);
    }

    // 收集整棵子树的 id，用于前端同步移除
    const deletedIds: string[] = [];
    const stack = [id];
    while (stack.length) {
      const current = stack.pop() as string;
      deletedIds.push(current);
      stack.push(...(childrenMap.get(current) ?? []));
    }

    for (const deletedId of deletedIds) {
      resetStream(deletedId);
    }
    await prisma.node.delete({ where: { id } });

    return { ok: true, deletedIds };
  });

  // 保存拖拽后的节点坐标
  app.patch('/api/nodes/:id/position', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { x?: number; y?: number };
    if (typeof body.x !== 'number' || typeof body.y !== 'number') {
      return sendError(reply, 400, 'NODE_POSITION_INVALID');
    }

    const node = await prisma.node.findUnique({
      where: { id },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return sendError(reply, 404, 'NODE_NOT_FOUND');
    }

    await prisma.node.update({
      where: { id },
      data: { positionX: body.x, positionY: body.y },
    });
    return { ok: true };
  });
}