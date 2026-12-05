import type { CanvasNode } from '../../api/types';

export const NODE_WIDTH = 420;

const GAP_X = 80;
const GAP_Y = 90;
const PADDING = 80;
const LINE_HEIGHT = 22;
const CHARS_PER_LINE = 26;

// 粗略估算节点高度，只用于布局，不要求精确
export function estimateHeight(content: string) {
  if (!content) return 140;
  const lines = content.split('\n');
  const wrapped = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / CHARS_PER_LINE)), 0);
  // 上限放宽，避免长回复在实测高度就绪前被严重低估
  return Math.min(20000, 110 + wrapped * LINE_HEIGHT);
}

// 竖向布局：每个分支的纵向间距只取决于自己父节点的高度
// 每个分支独占一段横向区间，父节点居中于子节点，保证连线在所属分支内竖直
// measuredHeights 为 React Flow 实测高度，用于修正估算误差
export function computePositions(
  order: string[],
  nodes: Record<string, CanvasNode>,
  measuredHeights: Record<string, number> = {},
) {
  const positions: Record<string, { x: number; y: number }> = {};
  const children = new Map<string, string[]>();
  const roots: string[] = [];

  const heightOf = (id: string) => measuredHeights[id] ?? estimateHeight(nodes[id].content);

  for (const id of order) {
    const node = nodes[id];
    if (!node) continue;
    const parentId = node.parentId && nodes[node.parentId] ? node.parentId : null;
    if (parentId) {
      const list = children.get(parentId);
      if (list) list.push(id);
      else children.set(parentId, [id]);
    } else {
      roots.push(id);
    }
  }

  // 每个节点占用的横向跨度：叶子节点为一个节点宽，父节点为所有子树跨度之和加间距
  // 这样递归摆放时每个分支都待在自己的横向区间内，不会跑到别的节点下面
  const spanOf = new Map<string, number>();

  const measure = (id: string): number => {
    const kids = children.get(id) ?? [];
    let width = 0;
    kids.forEach((child, index) => {
      if (index > 0) width += GAP_X;
      width += measure(child);
    });

    const span = Math.max(NODE_WIDTH, width);
    spanOf.set(id, span);
    return span;
  };

  for (const root of roots) {
    measure(root);
  }

  // 递归摆放：子节点纵向紧跟父节点底部，横向按子树顺序排开并让父节点居中
  const place = (id: string, left: number, y: number) => {
    const kids = children.get(id) ?? [];

    if (!kids.length) {
      positions[id] = { x: left, y };
      return;
    }

    const childY = y + heightOf(id) + GAP_Y;
    let cursorX = left;
    let firstChildX = 0;
    let lastChildX = 0;
    kids.forEach((child, index) => {
      if (index > 0) cursorX += GAP_X;
      place(child, cursorX, childY);
      if (index === 0) firstChildX = positions[child].x;
      lastChildX = positions[child].x;
      cursorX += spanOf.get(child) ?? NODE_WIDTH;
    });

    positions[id] = { x: (firstChildX + lastChildX) / 2, y };
  };

  let rootX = PADDING;
  roots.forEach((root, index) => {
    if (index > 0) rootX += GAP_X;
    place(root, rootX, PADDING);
    rootX += spanOf.get(root) ?? NODE_WIDTH;
  });

  return positions;
}