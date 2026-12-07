import { prisma } from '../prisma';
import { msg } from '../messages';

interface AttachmentLike {
  filename: string;
  extractedText: string | null;
}

interface NodeLike {
  id: string;
  parentId: string | null;
  role: string;
  content: string;
  attachments: AttachmentLike[];
}

// 把节点正文和附件抽取出的文本拼在一起，作为模型输入
function withAttachments(node: NodeLike) {
  const extra = node.attachments
    .filter((item) => item.extractedText)
    .map((item) => `\n\n[附件 ${item.filename}]\n${item.extractedText}`)
    .join('');
  return node.content + extra;
}

// 沿 parentId 回溯祖先链，组装本次生成需要的上下文
export async function buildGenerationPayload(nodeId: string) {
  const node = await prisma.node.findUnique({
    where: { id: nodeId },
    include: {
      attachments: true,
      contextRefs: { include: { refNode: { include: { attachments: true } } } },
      canvas: { select: { userId: true } },
    },
  });
  if (!node) {
    throw new Error(msg('NODE_NOT_FOUND'));
  }

  const canvasNodes = await prisma.node.findMany({
    where: { canvasId: node.canvasId },
    include: { attachments: true },
  });
  const byId = new Map(canvasNodes.map((item) => [item.id, item]));

  const chain: NodeLike[] = [];
  let cursor = node.parentId;
  while (cursor) {
    const current = byId.get(cursor);
    if (!current) break;
    chain.unshift(current);
    cursor = current.parentId;
  }

  // 链尾是本次用户输入节点，作为 prompt；其余作为历史消息
  // 图片助手节点的正文为空，只保留有文本内容的历史，避免上游收到空消息
  const last = chain[chain.length - 1];
  const order = chain
    .slice(0, -1)
    .map((item) => ({
      role: item.role.toLowerCase(),
      content: withAttachments(item),
    }))
    .filter((item) => item.content.trim().length > 0);

  const chainIds = new Set(chain.map((item) => item.id));
  const references = (node.contextRefs ?? [])
    .map((ref) => ref.refNode)
    .filter((refNode) => !chainIds.has(refNode.id))
    .map((refNode) => ({
      title: refNode.role === 'USER' ? msg('PROMPT_REF_USER_NODE') : msg('PROMPT_REF_ASSISTANT_NODE'),
      content: withAttachments(refNode),
    }))
    .filter((item) => item.content.trim().length > 0);

  return {
    canvasId: node.canvasId,
    userId: node.canvas.userId,
    model: node.model ?? '',
    order,
    references,
    prompt: last ? withAttachments(last) : '',
    contextNodeIds: chain.map((item) => item.id),
    // 生成完成后是否需要人工审批
    requireApproval: node.requireApproval,
  };
}