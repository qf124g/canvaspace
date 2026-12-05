import type { FastifyInstance } from 'fastify';
import { authGuard } from '../auth';
import { prisma } from '../prisma';
import { joinStream, leaveStream, resetStream, stopStream, type Subscriber } from '../services/stream';

export async function nodeRoutes(app: FastifyInstance) {
  // SSE 流式输出
  app.get('/api/nodes/:id/stream', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const node = await prisma.node.findUnique({
      where: { id },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return reply.code(404).send({ message: '节点不存在' });
    }
    if (node.role !== 'ASSISTANT') {
      return reply.code(400).send({ message: '只有助手节点可以生成' });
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
      const message = error instanceof Error ? error.message : '生成失败';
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
      return reply.code(404).send({ message: '节点不存在' });
    }
    if (node.role !== 'ASSISTANT') {
      return reply.code(400).send({ message: '只有助手节点可以重新生成' });
    }

    resetStream(id);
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
      return reply.code(404).send({ message: '节点不存在' });
    }
    if (node.role !== 'ASSISTANT') {
      return reply.code(400).send({ message: '只有助手节点可以停止生成' });
    }
    if (!(await stopStream(id))) {
      return reply.code(400).send({ message: '该节点没有正在进行的生成' });
    }
    return { ok: true };
  });

  // 人工审批助手节点：通过后节点完成，驳回后标记为已驳回
  app.post('/api/nodes/:id/approval', { preHandler: authGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { decision?: string; comment?: string };
    if (body.decision !== 'approve' && body.decision !== 'reject') {
      return reply.code(400).send({ message: '审批决定无效' });
    }

    const node = await prisma.node.findUnique({
      where: { id },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return reply.code(404).send({ message: '节点不存在' });
    }
    if (node.status !== 'WAITING_APPROVAL') {
      return reply.code(400).send({ message: '该节点不在待审批状态' });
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
      return reply.code(404).send({ message: '节点不存在' });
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
      return reply.code(404).send({ message: '节点不存在' });
    }
    // 根节点是画布的起点，删除后整张画布无法继续使用
    if (!node.parentId) {
      return reply.code(400).send({ message: '根节点不能删除' });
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
      return reply.code(400).send({ message: '坐标无效' });
    }

    const node = await prisma.node.findUnique({
      where: { id },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== req.userId) {
      return reply.code(404).send({ message: '节点不存在' });
    }

    await prisma.node.update({
      where: { id },
      data: { positionX: body.x, positionY: body.y },
    });
    return { ok: true };
  });
}