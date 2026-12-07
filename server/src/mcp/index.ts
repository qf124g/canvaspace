import 'dotenv/config';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { prisma } from '../prisma';
import { env } from '../env';
import { createImageTurnNodes, generateImageForNode } from '../services/image';

// MCP 通过 stdio 与本地 Agent 通信，stdout 只能输出协议消息，日志统一走 stderr
function log(message: string) {
  console.error(`[loop-canvas-mcp] ${message}`);
}

function asText(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function asError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: 'text' as const, text: `错误：${message}` }],
    isError: true,
  };
}

async function main() {
  const email = process.env.MCP_USER_EMAIL?.trim();
  if (!email) {
    log('缺少 MCP_USER_EMAIL，无法确定操作哪个用户的画布');
    process.exit(1);
  }
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, email: true } });
  if (!user) {
    log(`用户不存在：${email}`);
    process.exit(1);
  }
  const ownerId = user.id;
  const ownerEmail = user.email;

  const baseUrl = (process.env.CANVAS_BASE_URL ?? 'http://127.0.0.1:3011').replace(/\/$/, '');

  const server = new McpServer({ name: 'loop-canvas', version: '0.1.0' });

  async function requireCanvas(canvasId: string) {
    const canvas = await prisma.canvas.findFirst({
      where: { id: canvasId, userId: ownerId },
      select: { id: true, title: true, shareToken: true },
    });
    if (!canvas) throw new Error('画布不存在');
    return canvas;
  }

  async function requireNode(nodeId: string) {
    const node = await prisma.node.findUnique({
      where: { id: nodeId },
      include: { canvas: { select: { userId: true } } },
    });
    if (!node || node.canvas.userId !== ownerId) throw new Error('节点不存在');
    return node;
  }

  function attachmentUrl(storageKey: string) {
    return `${baseUrl}/uploads/${storageKey}`;
  }

  async function resolveImageModel() {
    if (process.env.MCP_IMAGE_MODEL) return process.env.MCP_IMAGE_MODEL;
    try {
      const response = await fetch(`${env.llmServiceUrl}/image-models`);
      if (response.ok) {
        const items = (await response.json()) as Array<{ id?: string }>;
        if (items[0]?.id) return items[0].id;
      }
    } catch {
      // 网关不可用时使用默认模型名，真正的错误在生成阶段返回
    }
    return 'black-forest-labs/FLUX.1-schnell';
  }

  server.registerTool(
    'list_canvases',
    {
      title: '列出画布',
      description: '列出当前用户的所有画布，返回 id、标题、节点数量与更新时间。',
    },
    async () => {
      try {
        const canvases = await prisma.canvas.findMany({
          where: { userId: ownerId },
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            title: true,
            updatedAt: true,
            _count: { select: { nodes: true } },
          },
        });
        return asText(
          canvases.map((item) => ({
            id: item.id,
            title: item.title,
            nodeCount: item._count.nodes,
            updatedAt: item.updatedAt,
          })),
        );
      } catch (error) {
        return asError(error);
      }
    },
  );

  server.registerTool(
    'get_canvas',
    {
      title: '读取画布',
      description: '读取指定画布的完整节点树，包含角色、类型、状态、正文、图片附件地址与父子关系。',
      inputSchema: { canvasId: z.string().describe('画布 id，可通过 list_canvases 获取') },
    },
    async ({ canvasId }) => {
      try {
        const canvas = await requireCanvas(canvasId);
        const nodes = await prisma.node.findMany({
          where: { canvasId },
          orderBy: { createdAt: 'asc' },
          include: { attachments: true },
        });
        return asText({
          canvas,
          nodes: nodes.map((node) => ({
            id: node.id,
            parentId: node.parentId,
            role: node.role,
            kind: node.kind,
            status: node.status,
            model: node.model,
            content: node.content,
            params: node.params,
            createdAt: node.createdAt,
            attachments: node.attachments.map((item) => ({
              id: item.id,
              filename: item.filename,
              mimeType: item.mimeType,
              url: attachmentUrl(item.storageKey),
            })),
          })),
        });
      } catch (error) {
        return asError(error);
      }
    },
  );

  server.registerTool(
    'create_node',
    {
      title: '创建节点',
      description: '在画布中创建一个文本节点，可指定父节点与角色，创建后状态为完成。',
      inputSchema: {
        canvasId: z.string(),
        parentId: z.string().optional().describe('父节点 id，省略时作为根节点'),
        role: z.enum(['USER', 'ASSISTANT']).default('ASSISTANT'),
        content: z.string().min(1).describe('节点正文，支持 Markdown'),
        model: z.string().optional().describe('写入节点的模型名，仅用于展示'),
      },
    },
    async ({ canvasId, parentId, role, content, model }) => {
      try {
        await requireCanvas(canvasId);
        if (parentId) {
          const parent = await prisma.node.findFirst({
            where: { id: parentId, canvasId },
            select: { id: true },
          });
          if (!parent) throw new Error('父节点不存在');
        }
        const node = await prisma.node.create({
          data: {
            canvasId,
            parentId: parentId ?? null,
            role,
            kind: 'TEXT',
            content,
            status: 'DONE',
            model: model ?? null,
          },
        });
        await prisma.canvas.update({ where: { id: canvasId }, data: { updatedAt: new Date() } });
        return asText(node);
      } catch (error) {
        return asError(error);
      }
    },
  );

  server.registerTool(
    'create_nodes',
    {
      title: '批量创建节点',
      description: '一次创建多个文本节点，适合让 Agent 把结构化结果批量写入画布。',
      inputSchema: {
        canvasId: z.string(),
        nodes: z
          .array(
            z.object({
              parentId: z.string().optional(),
              role: z.enum(['USER', 'ASSISTANT']).default('ASSISTANT'),
              content: z.string().min(1),
              model: z.string().optional(),
            }),
          )
          .min(1)
          .max(50),
      },
    },
    async ({ canvasId, nodes }) => {
      try {
        await requireCanvas(canvasId);
        const parentIds = [...new Set(nodes.map((item) => item.parentId).filter(Boolean))] as string[];
        if (parentIds.length) {
          const existing = await prisma.node.findMany({
            where: { id: { in: parentIds }, canvasId },
            select: { id: true },
          });
          if (existing.length !== parentIds.length) throw new Error('存在不属于该画布的父节点');
        }
        const created = await prisma.$transaction(
          nodes.map((item) =>
            prisma.node.create({
              data: {
                canvasId,
                parentId: item.parentId ?? null,
                role: item.role,
                kind: 'TEXT',
                content: item.content,
                status: 'DONE',
                model: item.model ?? null,
              },
            }),
          ),
        );
        await prisma.canvas.update({ where: { id: canvasId }, data: { updatedAt: new Date() } });
        return asText(created);
      } catch (error) {
        return asError(error);
      }
    },
  );

  server.registerTool(
    'update_node',
    {
      title: '更新节点',
      description: '修改文本节点的正文、模型或状态，用于 Agent 回写生成结果。',
      inputSchema: {
        nodeId: z.string(),
        content: z.string().optional(),
        model: z.string().optional(),
        status: z.enum(['DONE', 'ERROR']).optional(),
        error: z.string().optional(),
      },
    },
    async ({ nodeId, content, model, status, error }) => {
      try {
        const node = await requireNode(nodeId);
        if (node.kind !== 'TEXT') throw new Error('只能更新文本节点');
        if (content === undefined && model === undefined && status === undefined && error === undefined) {
          throw new Error('没有需要更新的字段');
        }
        const updated = await prisma.node.update({
          where: { id: nodeId },
          data: {
            ...(content !== undefined ? { content } : {}),
            ...(model !== undefined ? { model } : {}),
            ...(status !== undefined ? { status } : {}),
            ...(error !== undefined ? { error } : {}),
          },
        });
        await prisma.canvas.update({
          where: { id: node.canvasId },
          data: { updatedAt: new Date() },
        });
        return asText(updated);
      } catch (err) {
        return asError(err);
      }
    },
  );

  server.registerTool(
    'generate_image',
    {
      title: '生成图片',
      description:
        '在画布中创建一次图片生成：先写入用户提示节点，再生成图片助手节点，等待图片生成完成后返回附件地址。',
      inputSchema: {
        canvasId: z.string(),
        parentId: z.string().optional().describe('挂载的父节点 id，省略时作为根分支'),
        prompt: z.string().min(1).describe('图片提示词'),
        model: z.string().optional().describe('生图模型，省略时使用网关返回的第一个模型'),
        size: z.string().optional().describe('图片尺寸，例如 1024x1024'),
      },
    },
    async ({ canvasId, parentId, prompt, model, size }) => {
      try {
        await requireCanvas(canvasId);
        if (parentId) {
          const parent = await prisma.node.findFirst({
            where: { id: parentId, canvasId },
            select: { id: true },
          });
          if (!parent) throw new Error('父节点不存在');
        }
        const resolvedModel = model ?? (await resolveImageModel());
        const turn = await createImageTurnNodes({
          canvasId,
          parentId: parentId ?? null,
          prompt,
          model: resolvedModel,
          size,
        });
        const imageNodeId = turn.imageNode?.id;
        if (!imageNodeId) throw new Error('图片节点创建失败');

        await prisma.node.update({ where: { id: imageNodeId }, data: { status: 'STREAMING' } });
        try {
          const attachment = await generateImageForNode(imageNodeId);
          return asText({
            userNode: turn.userNode,
            imageNode: { ...turn.imageNode, status: 'DONE' },
            attachment: {
              id: attachment.id,
              filename: attachment.filename,
              mimeType: attachment.mimeType,
              url: attachmentUrl(attachment.storageKey),
            },
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await prisma.node
            .update({ where: { id: imageNodeId }, data: { status: 'ERROR', error: message } })
            .catch(() => undefined);
          throw error;
        }
      } catch (error) {
        return asError(error);
      }
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  log(`已连接，操作账号 ${ownerEmail}`);
}

main().catch((error) => {
  log(error instanceof Error ? error.message : String(error));
  process.exit(1);
});