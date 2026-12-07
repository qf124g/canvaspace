import { create } from 'zustand';
import type { Attachment, CanvasNode, NodeStatus } from '../api/types';

interface CanvasState {
  nodes: Record<string, CanvasNode>;
  order: string[];
  selectedId: string | null;
  // 多选引用：补充到下次生成的上下文
  selectedIds: string[];
  setCanvas: (nodes: CanvasNode[]) => void;
  addNodes: (nodes: CanvasNode[]) => void;
  appendContent: (id: string, text: string) => void;
  setContent: (id: string, content: string) => void;
  setStatus: (id: string, status: NodeStatus, error?: string | null) => void;
  setAttachments: (id: string, attachments: Attachment[]) => void;
  resetNode: (id: string) => void;
  removeNodes: (ids: string[]) => void;
  select: (id: string | null) => void;
  toggleRef: (id: string) => void;
  clearRefs: () => void;
  reset: () => void;
}

function normalize(node: CanvasNode): CanvasNode {
  return { ...node, attachments: node.attachments ?? [] };
}

export const useCanvasStore = create<CanvasState>((set) => ({
  nodes: {},
  order: [],
  selectedId: null,
  selectedIds: [],

  setCanvas: (nodes) =>
    set({
      nodes: Object.fromEntries(nodes.map((node) => [node.id, normalize(node)])),
      order: nodes.map((node) => node.id),
      selectedId: null,
      selectedIds: [],
    }),

  addNodes: (nodes) =>
    set((state) => {
      const nextNodes = { ...state.nodes };
      const nextOrder = [...state.order];
      for (const node of nodes) {
        if (nextNodes[node.id]) continue;
        nextNodes[node.id] = normalize(node);
        nextOrder.push(node.id);
      }
      return { nodes: nextNodes, order: nextOrder };
    }),

  appendContent: (id, text) =>
    set((state) => {
      const node = state.nodes[id];
      if (!node) return state;
      return {
        nodes: {
          ...state.nodes,
          [id]: {
            ...node,
            content: node.content + text,
            status: node.status === 'PENDING' ? 'STREAMING' : node.status,
          },
        },
      };
    }),

  setContent: (id, content) =>
    set((state) => {
      const node = state.nodes[id];
      if (!node) return state;
      return {
        nodes: {
          ...state.nodes,
          [id]: {
            ...node,
            content,
            status: node.status === 'PENDING' ? 'STREAMING' : node.status,
          },
        },
      };
    }),

  setStatus: (id, status, error = null) =>
    set((state) => {
      const node = state.nodes[id];
      if (!node) return state;
      return { nodes: { ...state.nodes, [id]: { ...node, status, error } } };
    }),

  setAttachments: (id, attachments) =>
    set((state) => {
      const node = state.nodes[id];
      if (!node) return state;
      return { nodes: { ...state.nodes, [id]: { ...node, attachments } } };
    }),

  resetNode: (id) =>
    set((state) => {
      const node = state.nodes[id];
      if (!node) return state;
      return {
        nodes: {
          ...state.nodes,
          [id]: { ...node, content: '', attachments: [], status: 'PENDING', error: null },
        },
      };
    }),

  removeNodes: (ids) =>
    set((state) => {
      const removed = new Set(ids);
      const nodes: Record<string, CanvasNode> = {};
      for (const id of state.order) {
        if (!removed.has(id) && state.nodes[id]) nodes[id] = state.nodes[id];
      }
      return {
        nodes,
        order: state.order.filter((id) => nodes[id]),
        selectedId: state.selectedId && !removed.has(state.selectedId) ? state.selectedId : null,
        selectedIds: state.selectedIds.filter((id) => !removed.has(id)),
      };
    }),

  select: (id) => set({ selectedId: id }),

  toggleRef: (id) =>
    set((state) => ({
      selectedIds: state.selectedIds.includes(id)
        ? state.selectedIds.filter((item) => item !== id)
        : [...state.selectedIds, id],
    })),

  clearRefs: () => set({ selectedIds: [] }),

  reset: () => set({ nodes: {}, order: [], selectedId: null, selectedIds: [] }),
}));