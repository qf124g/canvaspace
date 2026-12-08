import { fetch } from 'undici';
import { prisma } from '../prisma';
import { env } from '../env';
import { buildGenerationPayload } from './context';
import { generateImageForNode } from './image';
import { msg } from '../messages';

export type SseSend = (event: string, data: unknown) => void;

export interface Subscriber {
  send: SseSend;
  close: () => void;
}

interface StreamEntry {
  userId: string;
  buffer: string;
  status: 'streaming' | 'done' | 'error';
  // 生成结束后的节点状态：DONE 或 WAITING_APPROVAL
  finalStatus: string;
  subscribers: Set<Subscriber>;
  // 重新生成时标记旧任务作废，避免旧结果覆盖新内容
  aborted: boolean;
  // 中止上游请求，用户停止与超时共用
  controller: AbortController;
  abortReason: 'user' | 'timeout' | null;
}

interface WaitingItem {
  userId: string;
  subscribers: Set<Subscriber>;
  // 进入队列的时间，用于统计排队时长
  enqueuedAt: number;
}

// 内存中的流式会话表：支持同一节点被多个连接订阅与断线重连
const entries = new Map<string, StreamEntry>();

// 超出并发上限的节点按用户分组排队，放行时在用户之间轮转
const waiting = new Map<string, WaitingItem>();
const userQueues = new Map<string, string[]>();
const userOrder: string[] = [];
// 当前各用户与全局正在生成的数量
const activeByUser = new Map<string, number>();
let activeTotal = 0;

function createEntry(userId: string, subscribers: Set<Subscriber>): StreamEntry {
  return {
    userId,
    buffer: '',
    status: 'streaming',
    finalStatus: 'DONE',
    subscribers,
    aborted: false,
    controller: new AbortController(),
    abortReason: null,
  };
}

function acquireSlot(userId: string) {
  activeTotal += 1;
  activeByUser.set(userId, (activeByUser.get(userId) ?? 0) + 1);
}

function releaseSlot(userId: string) {
  activeTotal = Math.max(0, activeTotal - 1);
  const left = (activeByUser.get(userId) ?? 1) - 1;
  if (left > 0) activeByUser.set(userId, left);
  else activeByUser.delete(userId);
}

// 把新连接接到已有生成会话，必要时补发快照或最终结果
function attachToEntry(entry: StreamEntry, nodeId: string, subscriber: Subscriber) {
  entry.subscribers.add(subscriber);
  subscriber.send('snapshot', { content: entry.buffer });
  if (entry.status === 'done') {
    subscriber.send('done', { nodeId, content: entry.buffer, status: entry.finalStatus });
    subscriber.close();
  }
}

// 占用并发名额并启动生成
function startEntry(nodeId: string, userId: string, subscribers: Set<Subscriber>) {
  // 多标签页或启动恢复同时触发时，复用已经存在的会话，避免重复请求模型
  const running = entries.get(nodeId);
  if (running) {
    for (const subscriber of subscribers) attachToEntry(running, nodeId, subscriber);
    return;
  }
  acquireSlot(userId);
  const entry = createEntry(userId, subscribers);
  entries.set(nodeId, entry);
  void runGeneration(nodeId, entry);
}

function sendStatus(subscribers: Iterable<Subscriber>, status: string) {
  for (const subscriber of subscribers) {
    subscriber.send('status', { status });
  }
}

function enqueue(nodeId: string, userId: string, subscribers: Set<Subscriber>) {
  // 启动恢复与页面刷新可能同时入队，已在运行或已在排队时不重复添加
  const running = entries.get(nodeId);
  if (running) {
    for (const subscriber of subscribers) attachToEntry(running, nodeId, subscriber);
    return;
  }
  const queued = waiting.get(nodeId);
  if (queued) {
    for (const subscriber of subscribers) queued.subscribers.add(subscriber);
    return;
  }

  waiting.set(nodeId, { userId, subscribers, enqueuedAt: Date.now() });
  const items = userQueues.get(userId);
  if (items) {
    items.push(nodeId);
  } else {
    userQueues.set(userId, [nodeId]);
    userOrder.push(userId);
  }
}

// 移出排队并返回等待项，用于停止、删除与重新生成
function dequeue(nodeId: string): WaitingItem | null {
  const item = waiting.get(nodeId);
  if (!item) return null;
  waiting.delete(nodeId);

  const items = userQueues.get(item.userId);
  if (items) {
    const index = items.indexOf(nodeId);
    if (index >= 0) items.splice(index, 1);
    if (!items.length) {
      userQueues.delete(item.userId);
      const orderIndex = userOrder.indexOf(item.userId);
      if (orderIndex >= 0) userOrder.splice(orderIndex, 1);
    }
  }
  return item;
}

// 按用户轮转取下一个可放行的节点，跳过已达单用户上限的用户
function takeNext(): string | null {
  for (let i = 0; i < userOrder.length; i += 1) {
    const userId = userOrder[i];
    const items = userQueues.get(userId);
    if (!items || !items.length) {
      userQueues.delete(userId);
      userOrder.splice(i, 1);
      i -= 1;
      continue;
    }
    if ((activeByUser.get(userId) ?? 0) >= env.generationMaxConcurrency) continue;

    const nodeId = items.shift() as string;
    if (items.length) {
      // 移到队尾，下次优先放行其他用户
      userOrder.splice(i, 1);
      userOrder.push(userId);
    } else {
      userQueues.delete(userId);
      userOrder.splice(i, 1);
    }
    return nodeId;
  }
  return null;
}

// 有空闲名额时依次放行排队节点：先进入待生成，再由生成流程转入输出中
async function pumpQueue() {
  while (activeTotal < env.generationGlobalMaxConcurrency) {
    const nodeId = takeNext();
    if (!nodeId) return;

    const item = waiting.get(nodeId);
    if (!item) continue;
    waiting.delete(nodeId);
    // 会话可能已被重连请求提前启动，避免同一节点同时跑两次生成
    if (entries.has(nodeId)) continue;

    // 先占住名额，避免多个生成同时结束推进队列时超限
    acquireSlot(item.userId);
    const waitMs = Date.now() - item.enqueuedAt;
    console.info(
      `[生成队列] 放行 node=${nodeId} user=${item.userId} waitMs=${waitMs} active=${activeTotal}`,
    );
    await prisma.node
      .update({ where: { id: nodeId }, data: { status: 'PENDING' } })
      .catch(() => undefined);
    sendStatus(item.subscribers, 'PENDING');

    const entry = createEntry(item.userId, item.subscribers);
    entries.set(nodeId, entry);
    void runGeneration(nodeId, entry);
  }
}

function parseEvent(block: string): { event: string; data: any } | null {
  let event = 'message';
  let dataText = '';
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataText += line.slice(5).trim();
    }
  }
  if (!dataText) return null;
  try {
    return { event, data: JSON.parse(dataText) };
  } catch {
    return null;
  }
}

function closeAll(entry: StreamEntry) {
  for (const subscriber of entry.subscribers) {
    try {
      subscriber.close();
    } catch {
      // 连接可能已断开，忽略
    }
  }
  entry.subscribers.clear();
}

export function leaveStream(nodeId: string, subscriber: Subscriber) {
  const entry = entries.get(nodeId);
  if (entry) {
    entry.subscribers.delete(subscriber);
    return;
  }
  waiting.get(nodeId)?.subscribers.delete(subscriber);
}

// 重新生成前清空该节点的流式会话
export function resetStream(nodeId: string) {
  const entry = entries.get(nodeId);
  if (entry) {
    entry.aborted = true;
    // 中止仍在进行中的上游请求
    entry.controller.abort();
    closeAll(entry);
    entries.delete(nodeId);
  }

  // 排队中的节点直接移出队列
  const item = dequeue(nodeId);
  if (!item) return;
  for (const subscriber of item.subscribers) {
    try {
      subscriber.close();
    } catch {
      // 连接可能已断开，忽略
    }
  }
}

// 主动停止生成：生成中的中止上游请求并保留部分内容，排队中的直接取消
export async function stopStream(nodeId: string) {
  const entry = entries.get(nodeId);
  if (entry) {
    if (entry.status !== 'streaming') return false;
    entry.abortReason = 'user';
    entry.controller.abort();
    return true;
  }

  const item = dequeue(nodeId);
  if (!item) return false;
  await prisma.node
    .update({ where: { id: nodeId }, data: { content: '', status: 'CANCELLED', error: null } })
    .catch(() => undefined);
  for (const subscriber of item.subscribers) {
    try {
      subscriber.send('cancelled', { nodeId, content: '' });
      subscriber.close();
    } catch {
      // 连接可能已断开，忽略
    }
  }
  return true;
}

// 新连接加入已有流，或为尚未生成的节点启动一次生成
export async function joinStream(nodeId: string, subscriber: Subscriber) {
  const node = await prisma.node.findUnique({
    where: { id: nodeId },
    select: {
      status: true,
      content: true,
      kind: true,
      attachments: true,
      canvas: { select: { userId: true } },
    },
  });
  if (!node) {
    subscriber.send('error', { code: 'NOT_FOUND', message: msg('NODE_NOT_FOUND') });
    subscriber.close();
    return;
  }
  const userId = node.canvas.userId;

  // 生成已结束的节点直接返回数据库中的最终结果，待审批、已驳回与已停止都视为终态
  if (
    node.status === 'DONE' ||
    node.status === 'WAITING_APPROVAL' ||
    node.status === 'REJECTED' ||
    node.status === 'CANCELLED'
  ) {
    subscriber.send('snapshot', { content: node.content, attachments: node.attachments });
    subscriber.send('done', {
      nodeId,
      content: node.content,
      status: node.status,
      attachments: node.attachments,
    });
    subscriber.close();
    return;
  }

  const existing = entries.get(nodeId);
  if (existing) {
    attachToEntry(existing, nodeId, subscriber);
    return;
  }

  // 已在排队：接上订阅，等轮到后再开始生成
  const queued = waiting.get(nodeId);
  if (queued) {
    queued.subscribers.add(subscriber);
    subscriber.send('status', { status: 'QUEUED' });
    subscriber.send('snapshot', { content: '' });
    return;
  }

  // 该用户或全局并发已满，进入等待队列
  const userActive = activeByUser.get(userId) ?? 0;
  if (
    userActive >= env.generationMaxConcurrency ||
    activeTotal >= env.generationGlobalMaxConcurrency
  ) {
    enqueue(nodeId, userId, new Set([subscriber]));
    await prisma.node
      .update({ where: { id: nodeId }, data: { status: 'QUEUED' } })
      .catch(() => undefined);
    subscriber.send('status', { status: 'QUEUED' });
    subscriber.send('snapshot', { content: '' });
    return;
  }

  startEntry(nodeId, userId, new Set([subscriber]));
}

// 服务重启后把数据库里未完成的节点重新排入队列，避免任务永久停留在中间态
// 只恢复最近一个生成超时周期内的任务，防止历史脏数据被意外重新执行
export async function resumePendingGenerations() {
  const since = new Date(Date.now() - env.generationTimeoutMs);
  const nodes = await prisma.node.findMany({
    where: {
      role: 'ASSISTANT',
      status: { in: ['QUEUED', 'PENDING', 'STREAMING'] },
      updatedAt: { gte: since },
    },
    select: { id: true, canvas: { select: { userId: true } } },
  });
  if (!nodes.length) return 0;

  for (const node of nodes) {
    await prisma.node
      .update({ where: { id: node.id }, data: { status: 'PENDING', error: null } })
      .catch(() => undefined);
    enqueue(node.id, node.canvas.userId, new Set());
  }
  console.info(`[生成恢复] 重新排队 ${nodes.length} 个未完成任务`);
  await pumpQueue();
  return nodes.length;
}

async function runGeneration(nodeId: string, entry: StreamEntry) {
  const startedAt = Date.now();
  const broadcast = (event: string, data: unknown) => {
    for (const subscriber of entry.subscribers) {
      subscriber.send(event, data);
    }
  };

  // 超过时限自动中止，避免长任务一直挂起
  const timeout = setTimeout(() => {
    entry.abortReason = 'timeout';
    entry.controller.abort();
  }, env.generationTimeoutMs);
  timeout.unref();

  try {
    const nodeInfo = await prisma.node.findUnique({
      where: { id: nodeId },
      select: { kind: true },
    });
    // 图片节点不复用文本流式逻辑，直接调用网关生图并等待结果
    if (nodeInfo?.kind === 'IMAGE') {
      await prisma.node
        .update({ where: { id: nodeId }, data: { status: 'STREAMING' } })
        .catch(() => undefined);
      broadcast('status', { status: 'STREAMING' });
      const attachment = await generateImageForNode(nodeId, entry.controller.signal);
      entry.status = 'done';
      entry.finalStatus = 'DONE';
      broadcast('status', { status: 'DONE' });
      broadcast('done', {
        nodeId,
        content: '',
        status: 'DONE',
        attachments: [attachment],
      });
      closeAll(entry);
      return;
    }

    const payload = await buildGenerationPayload(nodeId);
    // 组装上下文完成，写入本次执行链路记录
    const contextBuiltAt = new Date();
    await prisma.generationTrace.upsert({
      where: { nodeId },
      create: {
        nodeId,
        userId: payload.userId,
        canvasId: payload.canvasId,
        model: payload.model,
        status: 'RUNNING',
        contextNodeIds: JSON.stringify(payload.contextNodeIds),
        referenceCount: payload.references.length,
        contextBuiltAt,
      },
      update: {
        model: payload.model,
        status: 'RUNNING',
        promptTokens: 0,
        completionTokens: 0,
        contextNodeIds: JSON.stringify(payload.contextNodeIds),
        referenceCount: payload.references.length,
        contextBuiltAt,
        requestStartedAt: null,
        firstTokenAt: null,
        completedAt: null,
        error: null,
      },
    });

    await prisma.node.update({
      where: { id: nodeId },
      data: { status: 'STREAMING', error: null },
    });
    broadcast('status', { status: 'STREAMING' });

    // 记录发起模型请求的时间点
    const requestStartedAt = new Date();
    await prisma.generationTrace.update({
      where: { nodeId },
      data: { requestStartedAt },
    });

    const res = await fetch(`${env.llmServiceUrl}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // 停止或超时时中止与模型服务的连接
      signal: entry.controller.signal,
      body: JSON.stringify({
        model: payload.model,
        order: payload.order,
        references: payload.references,
        prompt: payload.prompt,
      }),
    });

    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        detail
          ? msg('GENERATE_UPSTREAM_FAILED_DETAIL', { status: res.status, detail: detail.slice(0, 200) })
          : msg('GENERATE_UPSTREAM_FAILED', { status: res.status }),
      );
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let raw = '';
    let full = '';
    let usage: unknown = null;
    let firstTokenAt: Date | null = null;

    while (true) {
      if (entry.aborted) return;
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let index = raw.indexOf('\n\n');
      while (index >= 0) {
        const block = raw.slice(0, index);
        raw = raw.slice(index + 2);
        index = raw.indexOf('\n\n');

        const parsed = parseEvent(block);
        if (!parsed) continue;

        if (parsed.event === 'delta') {
          const text = String(parsed.data.text ?? '');
          if (text) {
            full += text;
            entry.buffer = full;
            // 首个增量到达时记录首字时间，只写一次
            if (!firstTokenAt) {
              firstTokenAt = new Date();
              await prisma.generationTrace
                .update({ where: { nodeId }, data: { firstTokenAt } })
                .catch(() => undefined);
            }
            broadcast('delta', { text });
          }
        } else if (parsed.event === 'usage') {
          usage = parsed.data;
        } else if (parsed.event === 'done') {
          if (typeof parsed.data.content === 'string') {
            full = parsed.data.content;
          }
        } else if (parsed.event === 'error') {
          throw new Error(String(parsed.data.message ?? msg('GENERATE_FAILED')));
        }
      }
    }

    if (entry.aborted) return;
    // 流刚结束就被停止时，仍按中止收尾，避免覆盖成完成
    if (entry.controller.signal.aborted) {
      throw new Error(msg('GENERATE_STOPPED'));
    }

    // 计算本次用量，供节点状态、用量表与执行链路共用
    const usageData = (usage ?? {}) as { promptTokens?: number; completionTokens?: number };
    const promptTokens = Math.max(0, Math.round(Number(usageData.promptTokens) || 0));
    const completionTokens = Math.max(0, Math.round(Number(usageData.completionTokens) || 0));

    // 需要审批的节点在生成结束后进入待审批状态
    const finalStatus = payload.requireApproval ? 'WAITING_APPROVAL' : 'DONE';
    entry.status = 'done';
    entry.finalStatus = finalStatus;
    entry.buffer = full;

    await prisma.node.update({
      where: { id: nodeId },
      data: { content: full, status: finalStatus, error: null },
    });
    if (payload.requireApproval) {
      await prisma.approval
        .upsert({
          where: { nodeId },
          create: { nodeId, status: 'PENDING' },
          update: { status: 'PENDING', comment: null, decidedAt: null },
        })
        .catch(() => undefined);
    }
    await prisma.generationTrace
      .update({
        where: { nodeId },
        data: {
          status: 'SUCCESS',
          promptTokens,
          completionTokens,
          completedAt: new Date(),
        },
      })
      .catch(() => undefined);
    await prisma.canvas.update({
      where: { id: payload.canvasId },
      data: { updatedAt: new Date() },
    });

    // 记录本次生成的 token 用量，重新生成时覆盖旧记录
    try {
      await prisma.usage.upsert({
        where: { nodeId },
        create: {
          nodeId,
          userId: payload.userId,
          canvasId: payload.canvasId,
          model: payload.model,
          promptTokens,
          completionTokens,
        },
        update: {
          model: payload.model,
          promptTokens,
          completionTokens,
          createdAt: new Date(),
        },
      });
    } catch {
      // 用量统计失败不影响本次生成结果
    }

    broadcast('usage', usage ?? { promptTokens: 0, completionTokens: 0 });
    broadcast('done', { nodeId, content: full, status: finalStatus });
    closeAll(entry);
  } catch (error) {
    if (entry.aborted) return;

    // 主动停止或超时会触发 AbortError，单独收尾
    if (entry.controller.signal.aborted) {
      entry.status = 'error';
      if (entry.abortReason === 'timeout') {
        const message = msg('GENERATE_TIMEOUT');
        await prisma.node
          .update({ where: { id: nodeId }, data: { status: 'ERROR', error: message } })
          .catch(() => undefined);
        await prisma.generationTrace
          .update({ where: { nodeId }, data: { status: 'ERROR', error: message, completedAt: new Date() } })
          .catch(() => undefined);
        broadcast('error', { code: 'GENERATE_TIMEOUT', message });
      } else {
        // 用户停止时保留已生成的部分内容
        const content = entry.buffer;
        entry.finalStatus = 'CANCELLED';
        await prisma.node
          .update({ where: { id: nodeId }, data: { content, status: 'CANCELLED', error: null } })
          .catch(() => undefined);
        await prisma.generationTrace
          .update({ where: { nodeId }, data: { status: 'CANCELLED', completedAt: new Date() } })
          .catch(() => undefined);
        broadcast('cancelled', { nodeId, content });
      }
      closeAll(entry);
      return;
    }

    entry.status = 'error';
    const message = error instanceof Error ? error.message : msg('GENERATE_FAILED');
    await prisma.node
      .update({ where: { id: nodeId }, data: { status: 'ERROR', error: message } })
      .catch(() => undefined);

    // 上下文组装失败时 trace 可能尚未写入，补齐一条失败记录
    const info = await prisma.node
      .findUnique({
        where: { id: nodeId },
        select: { canvasId: true, model: true, canvas: { select: { userId: true } } },
      })
      .catch(() => null);
    if (info) {
      await prisma.generationTrace
        .upsert({
          where: { nodeId },
          create: {
            nodeId,
            userId: info.canvas.userId,
            canvasId: info.canvasId,
            model: info.model ?? '',
            status: 'ERROR',
            error: message,
            completedAt: new Date(),
          },
          update: { status: 'ERROR', error: message, completedAt: new Date() },
        })
        .catch(() => undefined);
    }

    broadcast('error', { code: 'GENERATE_FAILED', message });
    closeAll(entry);
  } finally {
    clearTimeout(timeout);
    // 释放该用户与全局的并发名额，并尝试放行排队节点
    releaseSlot(entry.userId);
    void pumpQueue();
    // 记录生成耗时与最终状态，便于观察排队与上游执行情况
    const finalStatus =
      entry.status === 'done'
        ? entry.finalStatus
        : entry.abortReason === 'user'
          ? 'CANCELLED'
          : 'ERROR';
    console.info(
      `[生成统计] node=${nodeId} status=${finalStatus} durationMs=${Date.now() - startedAt}`,
    );
    // 短暂保留结果，方便重连读取；已被重新生成替换的旧会话不清理新会话
    if (entries.get(nodeId) === entry) {
      const timer = setTimeout(() => entries.delete(nodeId), 30000);
      timer.unref();
    }
  }
}