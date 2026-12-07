import { describe, expect, it } from 'vitest';
import type { CanvasNode } from '../api/types';
import { buildExportJson, buildMarkdown, sanitizeFilename } from './exportFormat';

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

describe('sanitizeFilename', () => {
  it('替换文件名中的非法字符', () => {
    expect(sanitizeFilename('a/b:c*?"<>|')).toBe('a_b_c______');
  });

  it('空标题使用默认名称', () => {
    expect(sanitizeFilename('   ')).toBe('画布');
  });
});

describe('buildMarkdown', () => {
  it('按父子层级深度优先导出，并标注模型与附件', () => {
    const { order, nodes } = build([
      makeNode({ id: 'root', role: 'USER', content: '对比两个模型' }),
      makeNode({
        id: 'a1',
        parentId: 'root',
        content: '第一个回答',
        model: 'model-a',
        attachments: [
          { id: 'att-1', filename: 'spec.pdf', mimeType: 'application/pdf', size: 10, storageKey: 'k' },
        ],
      }),
      makeNode({ id: 'a2', parentId: 'root', content: '', model: 'model-b' }),
      makeNode({ id: 'follow', parentId: 'a1', role: 'USER', content: '继续追问' }),
    ]);

    const markdown = buildMarkdown('对比测试', nodes, order);

    expect(markdown.startsWith('# 对比测试\n')).toBe(true);
    expect(markdown).toContain('## 用户\n\n对比两个模型');
    expect(markdown).toContain('## 助手 · model-a\n\n第一个回答');
    expect(markdown).toContain('附件：\n- spec.pdf');
    expect(markdown).toContain('### 用户\n\n继续追问');
    expect(markdown).toContain('## 助手 · model-b\n\n（空）');

    // 第一分支的追问应排在其兄弟助手节点之前
    expect(markdown.indexOf('### 用户')).toBeLessThan(markdown.indexOf('## 助手 · model-b'));
  });

  it('多个根节点按 order 顺序导出', () => {
    const { order, nodes } = build([
      makeNode({ id: 'r1', role: 'USER', content: '一' }),
      makeNode({ id: 'r2', role: 'USER', content: '二' }),
    ]);

    const markdown = buildMarkdown('多根', nodes, order);
    expect(markdown.indexOf('一')).toBeLessThan(markdown.indexOf('二'));
  });
});

describe('buildExportJson', () => {
  it('只输出画布内容字段并保留附件信息', () => {
    const { order, nodes } = build([
      makeNode({
        id: 'root',
        role: 'USER',
        content: '问题',
        attachments: [
          { id: 'att-1', filename: 'a.txt', mimeType: 'text/plain', size: 3, storageKey: 'k' },
        ],
      }),
      makeNode({ id: 'reply', parentId: 'root', model: 'model-a', content: '回答' }),
    ]);

    const payload = buildExportJson('导出', nodes, [...order, 'missing'], '2026-12-04T00:00:00.000Z');

    expect(payload.title).toBe('导出');
    expect(payload.exportedAt).toBe('2026-12-04T00:00:00.000Z');
    expect(payload.nodes).toHaveLength(2);
    expect(payload.nodes[0]).toMatchObject({
      id: 'root',
      parentId: null,
      role: 'USER',
      content: '问题',
      attachments: [{ id: 'att-1', filename: 'a.txt', mimeType: 'text/plain', size: 3 }],
    });
    expect(payload.nodes[1]).toMatchObject({ id: 'reply', parentId: 'root', model: 'model-a' });
    expect(payload.nodes[0]).not.toHaveProperty('canvasId');
    expect(payload.nodes[0]).not.toHaveProperty('storageKey');
  });
});