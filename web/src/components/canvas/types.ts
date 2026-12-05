import type { Node } from '@xyflow/react';

// 画布节点只保存 id，正文由节点组件自行订阅，避免流式增量触发整张画布重渲染
export type BoardNode = Node<{ nodeId: string }, 'canvasNode'>;