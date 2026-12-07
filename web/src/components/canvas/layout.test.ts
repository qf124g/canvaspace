import { describe, expect, it } from 'vitest';
import type { CanvasNode } from '../../api/types';
import { computePositions, estimateHeight, NODE_WIDTH } from './layout';

// 布局常量，与 layout.ts 保持一致
const PADDING = 80;
const GAP_X = 80;
const GAP_Y = 90;
const EMPTY_HEIGHT = 140;

function makeNode(partial: Partial<CanvasNode> & { id: string }): CanvasNode {
  return {
    canvasId: 'canvas',
    parentId: null,
    role: 'ASSISTANT',
    kind: 'TEXT',
    content: '',
    params: null,
    status: 'DONE',
    model: null,
    error: null,
    positionX: null,
    positionY: null,
    requireApproval: false,
    attachments: [],
    ...partial,
  };
}

function build(nodes: CanvasNode[]) {
  return {
    order: nodes.map((node) => node.id),
    nodes: Object.fromEntries(nodes.map((node) => [node.id, node])),
  };
}

describe('estimateHeight', () => {
  it('空内容使用固定高度', () => {
    expect(estimateHeight('')).toBe(EMPTY_HEIGHT);
  });

  it('长内容不再被 1600 截断', () => {
    const height = estimateHeight('x'.repeat(5000));
    // 单行 5000 字符，按每行 26 字符换行
    expect(height).toBe(110 + Math.ceil(5000 / 26) * 22);
    expect(height).toBeGreaterThan(1600);
  });

  it('保留 20000 的极端上限', () => {
    expect(estimateHeight('x'.repeat(1_000_000))).toBe(20000);
  });
});

describe('computePositions 竖向布局', () => {
  it('链路节点自上而下排列，列坐标相同', () => {
    const { order, nodes } = build([
      makeNode({ id: 'root', role: 'USER' }),
      makeNode({ id: 'reply', parentId: 'root' }),
      makeNode({ id: 'next', parentId: 'reply', role: 'USER' }),
    ]);

    const positions = computePositions(order, nodes);

    expect(positions.root.x).toBe(PADDING);
    expect(positions.reply.x).toBe(PADDING);
    expect(positions.next.x).toBe(PADDING);

    expect(positions.reply.y).toBe(PADDING + EMPTY_HEIGHT + GAP_Y);
    expect(positions.next.y).toBe(PADDING + (EMPTY_HEIGHT + GAP_Y) * 2);
  });

  it('同层兄弟节点横向排开且不重叠', () => {
    const { order, nodes } = build([
      makeNode({ id: 'root', role: 'USER' }),
      makeNode({ id: 'a', parentId: 'root' }),
      makeNode({ id: 'b', parentId: 'root' }),
    ]);

    const positions = computePositions(order, nodes);

    expect(positions.a.y).toBe(positions.b.y);
    expect(positions.a.x).toBe(PADDING);
    expect(positions.b.x).toBe(PADDING + NODE_WIDTH + GAP_X);
    expect(positions.b.x - positions.a.x).toBeGreaterThanOrEqual(NODE_WIDTH + GAP_X);
  });

  it('使用实测高度修正长回复后的节点位置', () => {
    const longHeight = 5580;
    const { order, nodes } = build([
      makeNode({ id: 'root', role: 'USER' }),
      makeNode({ id: 'long', parentId: 'root', content: '很长的回复' }),
      makeNode({ id: 'next', parentId: 'long', role: 'USER' }),
    ]);

    const positions = computePositions(order, nodes, { long: longHeight });

    // 下一行必须从长节点底部加间距之后开始
    expect(positions.next.y).toBe(positions.long.y + longHeight + GAP_Y);
    expect(positions.next.y).toBeGreaterThan(positions.long.y + estimateHeight(nodes.long.content));
  });

  it('同一行按最高节点计算行高', () => {
    const { order, nodes } = build([
      makeNode({ id: 'root', role: 'USER' }),
      makeNode({ id: 'a', parentId: 'root' }),
      makeNode({ id: 'aChild', parentId: 'a' }),
      makeNode({ id: 'b', parentId: 'root' }),
    ]);

    const positions = computePositions(order, nodes, { a: 1000, b: 200 });

    // 第二行（深度 1）行高取 a 的 1000，而 b 的 200 不参与
    const rowOneY = PADDING + EMPTY_HEIGHT + GAP_Y;
    expect(positions.a.y).toBe(rowOneY);
    expect(positions.b.y).toBe(rowOneY);
    expect(positions.aChild.y).toBe(rowOneY + 1000 + GAP_Y);
  });

  it('父节点缺失时按根节点处理', () => {
    const { order, nodes } = build([
      makeNode({ id: 'orphan', parentId: 'missing', role: 'USER' }),
      makeNode({ id: 'child', parentId: 'orphan' }),
    ]);

    const positions = computePositions(order, nodes);

    expect(positions.orphan.y).toBe(PADDING);
    expect(positions.child.y).toBe(PADDING + EMPTY_HEIGHT + GAP_Y);
  });

  it('长回复之后的多级节点逐层递增，不出现位置重叠', () => {
    const longHeight = 4000;
    const { order, nodes } = build([
      makeNode({ id: 'n0', role: 'USER' }),
      makeNode({ id: 'n1', parentId: 'n0', content: '长回复' }),
      makeNode({ id: 'n2', parentId: 'n1', role: 'USER' }),
      makeNode({ id: 'n3', parentId: 'n2' }),
    ]);

    const positions = computePositions(order, nodes, { n1: longHeight });

    const chain = ['n0', 'n1', 'n2', 'n3'];
    const heights: Record<string, number> = {
      n0: estimateHeight(nodes.n0.content),
      n1: longHeight,
      n2: estimateHeight(nodes.n2.content),
      n3: estimateHeight(nodes.n3.content),
    };

    for (let i = 1; i < chain.length; i += 1) {
      const prev = positions[chain[i - 1]];
      const current = positions[chain[i]];
      expect(current.y).toBeGreaterThanOrEqual(prev.y + heights[chain[i - 1]] + GAP_Y);
    }
  });
});