import type { CanvasNode } from '../api/types';

// 去掉文件名中的非法字符
export function sanitizeFilename(name: string) {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned || '画布';
}

// 按 parentId 从根节点深度优先导出，保持画布阅读顺序
export function buildMarkdown(
  title: string,
  nodes: Record<string, CanvasNode>,
  order: string[],
) {
  const childrenMap = new Map<string | null, string[]>();
  for (const id of order) {
    const node = nodes[id];
    if (!node) continue;
    const list = childrenMap.get(node.parentId) ?? [];
    list.push(id);
    childrenMap.set(node.parentId, list);
  }

  const lines: string[] = [`# ${title}`, ''];
  const visit = (id: string, depth: number) => {
    const node = nodes[id];
    if (!node) return;
    const heading = '#'.repeat(Math.min(6, depth + 2));
    const role =
      node.role === 'USER' ? '用户' : `助手${node.model ? ` · ${node.model}` : ''}`;
    lines.push(`${heading} ${role}`, '', node.content.trim() || '（空）', '');
    if (node.attachments.length > 0) {
      lines.push('附件：', ...node.attachments.map((item) => `- ${item.filename}`), '');
    }
    for (const childId of childrenMap.get(id) ?? []) {
      visit(childId, depth + 1);
    }
  };

  for (const rootId of childrenMap.get(null) ?? []) {
    visit(rootId, 0);
  }
  return lines.join('\n');
}

// 导出 JSON 时只保留画布内容相关字段
export function buildExportJson(
  title: string,
  nodes: Record<string, CanvasNode>,
  order: string[],
  exportedAt: string,
) {
  return {
    title,
    exportedAt,
    nodes: order
      .filter((id) => nodes[id])
      .map((id) => {
        const node = nodes[id];
        return {
          id: node.id,
          parentId: node.parentId,
          role: node.role,
          content: node.content,
          status: node.status,
          model: node.model,
          positionX: node.positionX,
          positionY: node.positionY,
          attachments: node.attachments.map((item) => ({
            id: item.id,
            filename: item.filename,
            mimeType: item.mimeType,
            size: item.size,
          })),
        };
      }),
  };
}