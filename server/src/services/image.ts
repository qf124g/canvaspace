import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fetch } from 'undici';
import { env } from '../env';
import { prisma } from '../prisma';
import { messages, msg } from '../messages';

export interface ImageParams {
  prompt: string;
  size?: string;
  seed?: number;
}

// 解析节点上保存的生图参数，格式异常时退化为空参数，由后续校验拦截
export function parseImageParams(raw: string | null): ImageParams {
  if (!raw) return { prompt: '' };
  try {
    const parsed = JSON.parse(raw) as Partial<ImageParams>;
    return {
      prompt: typeof parsed.prompt === 'string' ? parsed.prompt : '',
      size: typeof parsed.size === 'string' ? parsed.size : undefined,
      seed: typeof parsed.seed === 'number' ? parsed.seed : undefined,
    };
  } catch {
    return { prompt: '' };
  }
}

const MIME_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
};

// 创建一次生图需要的用户提示节点与图片助手节点，供 REST 与 MCP 复用
export async function createImageTurnNodes(options: {
  canvasId: string;
  parentId: string | null;
  prompt: string;
  model: string;
  size?: string;
}) {
  const canvas = await prisma.canvas.findUnique({
    where: { id: options.canvasId },
    select: { title: true },
  });

  const created = await prisma.$transaction(async (tx) => {
    const userNode = await tx.node.create({
      data: {
        canvasId: options.canvasId,
        parentId: options.parentId,
        role: 'USER',
        kind: 'TEXT',
        content: options.prompt,
        status: 'DONE',
        model: options.model,
      },
    });
    const imageNode = await tx.node.create({
      data: {
        canvasId: options.canvasId,
        parentId: userNode.id,
        role: 'ASSISTANT',
        kind: 'IMAGE',
        content: '',
        status: 'PENDING',
        model: options.model,
        params: JSON.stringify({ prompt: options.prompt, size: options.size || '1024x1024' }),
      },
    });
    return { userNodeId: userNode.id, imageNodeId: imageNode.id };
  });

  const title =
    canvas?.title === messages.CANVAS_DEFAULT_TITLE
      ? options.prompt.slice(0, 40)
      : canvas?.title ?? messages.CANVAS_DEFAULT_TITLE;
  await prisma.canvas.update({
    where: { id: options.canvasId },
    data: { title, updatedAt: new Date() },
  });

  const [userNode, imageNode] = await Promise.all([
    prisma.node.findUnique({ where: { id: created.userNodeId }, include: { attachments: true } }),
    prisma.node.findUnique({ where: { id: created.imageNodeId }, include: { attachments: true } }),
  ]);
  return { userNode, imageNode, canvasTitle: title };
}

function extFor(mime: string): string {
  return MIME_EXT[mime] ?? '.png';
}

async function downloadImage(url: string, signal?: AbortSignal) {
  if (url.startsWith('data:')) {
    const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
    if (!match || !match[2]) {
      throw new Error(msg('IMAGE_SERVICE_FAILED'));
    }
    const mime = match[1] || 'image/png';
    const buffer = Buffer.from(match[3], 'base64');
    return { buffer, mime };
  }

  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(msg('IMAGE_SERVICE_FAILED'));
  }
  const mime = (response.headers.get('content-type') ?? 'image/png').split(';')[0];
  const buffer = Buffer.from(await response.arrayBuffer());
  return { buffer, mime };
}

// 调用网关生成图片，下载后写入本地附件目录，并把节点更新为完成态
export async function generateImageForNode(nodeId: string, signal?: AbortSignal) {
  const node = await prisma.node.findUnique({
    where: { id: nodeId },
    include: { canvas: { select: { userId: true } } },
  });
  if (!node || node.kind !== 'IMAGE') {
    throw new Error(msg('IMAGE_NODE_ONLY'));
  }

  const params = parseImageParams(node.params);
  const prompt = (params.prompt || node.content).trim();
  if (!prompt) {
    throw new Error(msg('IMAGE_PROMPT_EMPTY'));
  }

  const response = await fetch(`${env.llmServiceUrl}/images/generations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: node.model,
      prompt,
      size: params.size,
      seed: params.seed,
    }),
    signal,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    let detail = text;
    try {
      const payload = JSON.parse(text) as { detail?: string; message?: string };
      detail = payload.detail ?? payload.message ?? text;
    } catch {
      // 非 JSON 响应直接使用原始文本
    }
    throw new Error(
      detail ? `${msg('IMAGE_SERVICE_FAILED')}：${detail.slice(0, 200)}` : msg('IMAGE_SERVICE_FAILED'),
    );
  }

  const payload = (await response.json()) as {
    images?: Array<{ url?: string }>;
    seed?: number;
  };
  const remoteUrl = payload.images?.[0]?.url;
  if (!remoteUrl) {
    throw new Error(msg('IMAGE_SERVICE_FAILED'));
  }

  const { buffer, mime } = await downloadImage(remoteUrl, signal);
  if (buffer.length > 20 * 1024 * 1024) {
    throw new Error(msg('IMAGE_SERVICE_FAILED'));
  }

  const ext = extFor(mime);
  await fs.promises.mkdir(env.uploadDir, { recursive: true });
  const storageKey = `${randomUUID()}${ext}`;
  await fs.promises.writeFile(path.join(env.uploadDir, storageKey), buffer);

  const attachment = await prisma.attachment.create({
    data: {
      userId: node.canvas.userId,
      nodeId,
      filename: `image-${Date.now()}${ext}`,
      mimeType: mime,
      size: buffer.length,
      storageKey,
    },
  });

  const nextParams: ImageParams = {
    ...params,
    seed: payload.seed ?? params.seed,
  };
  const now = new Date();
  await prisma.node.update({
    where: { id: nodeId },
    data: {
      status: 'DONE',
      content: '',
      error: null,
      params: JSON.stringify(nextParams),
    },
  });
  await prisma.generationTrace
    .upsert({
      where: { nodeId },
      create: {
        nodeId,
        userId: node.canvas.userId,
        canvasId: node.canvasId,
        model: node.model ?? '',
        status: 'SUCCESS',
        completedAt: now,
      },
      update: {
        status: 'SUCCESS',
        error: null,
        completedAt: now,
      },
    })
    .catch(() => undefined);
  await prisma.canvas
    .update({ where: { id: node.canvasId }, data: { updatedAt: now } })
    .catch(() => undefined);

  return attachment;
}