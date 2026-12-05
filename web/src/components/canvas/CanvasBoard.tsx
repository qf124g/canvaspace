import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type NodeTypes,
} from '@xyflow/react';
import { useCanvasStore } from '../../stores/canvasStore';
import NodeCard from './NodeCard';
import { NodeActionsContext, type NodeActions } from './actions';
import { computePositions, estimateHeight, NODE_WIDTH } from './layout';
import type { BoardNode } from './types';

const nodeTypes: NodeTypes = { canvasNode: NodeCard };

function Board({ actions }: { actions: NodeActions }) {
  const { fitView, setCenter, getZoom, getInternalNode } = useReactFlow();
  const hasFit = useRef(false);
  const initializedRef = useRef(false);
  const prevOrderRef = useRef<string[]>([]);
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const sizesRef = useRef<Record<string, number>>({});
  const pendingFocusRef = useRef<string | null>(null);

  // 只订阅影响布局的字段，流式正文增量不会触发画布重渲染
  const layoutKey = useCanvasStore((state) =>
    state.order
      .map((id) => {
        const node = state.nodes[id];
        return `${id}:${node?.status ?? ''}`;
      })
      .join('|'),
  );
  const order = useCanvasStore((state) => state.order);

  const positions = useMemo(() => {
    const { order, nodes } = useCanvasStore.getState();
    return computePositions(order, nodes, sizes);
  }, [layoutKey, sizes]);

  const rfNodes = useMemo<BoardNode[]>(() => {
    const { order, nodes } = useCanvasStore.getState();
    return order
      .filter((id) => nodes[id] && positions[id])
      .map((id) => ({
        id,
        type: 'canvasNode',
        position: positions[id],
        data: { nodeId: id },
        draggable: false,
        // 受控模式下 React Flow 不会把实测尺寸写回节点对象，而 MiniMap 依赖节点自身的宽高
        // 这里显式提供，否则缩略图里看不到任何节点
        measured: {
          width: NODE_WIDTH,
          height: sizes[id] ?? estimateHeight(nodes[id].content),
        },
      }));
  }, [layoutKey, positions, sizes]);

  const rfEdges = useMemo<Edge[]>(() => {
    const { order, nodes } = useCanvasStore.getState();
    const edges: Edge[] = [];
    for (const id of order) {
      const node = nodes[id];
      const parentId = node?.parentId;
      if (!node || !parentId || !nodes[parentId]) continue;
      edges.push({
        id: `e-${parentId}-${id}`,
        source: parentId,
        target: id,
        type: 'smoothstep',
        animated: node.status === 'STREAMING',
      });
    }
    return edges;
  }, [layoutKey]);

  useEffect(() => {
    if (!order.length || hasFit.current) return;
    hasFit.current = true;
    // 等实测高度修正布局后再 fit，避免初始位置跳动
    const timer = setTimeout(() => fitView({ padding: 0.2 }), 120);
    return () => clearTimeout(timer);
  }, [order.length, fitView]);

  // 记录新增节点，等实测高度完成后再把视口定位过去
  useEffect(() => {
    const prev = prevOrderRef.current;
    prevOrderRef.current = order;

    if (!initializedRef.current) {
      if (!order.length) return;
      initializedRef.current = true;
      return;
    }

    const added = order.filter((id) => !prev.includes(id));
    if (added.length) {
      pendingFocusRef.current = added[added.length - 1];
    }
  }, [order]);

  // 用 React Flow 实测高度重算行高，修正长回复导致的节点重叠
  useEffect(() => {
    let cancelled = false;

    const measure = () => {
      if (cancelled) return;

      const measured: Record<string, number> = {};
      const { order: ids, nodes } = useCanvasStore.getState();
      for (const id of ids) {
        // 公共 getNodes 不保证带 measured，内部节点才有真实尺寸
        const height = getInternalNode(id)?.measured?.height;
        if (height) measured[id] = height;
      }

      const prev = sizesRef.current;
      let changed = Object.keys(measured).length !== Object.keys(prev).length;
      if (!changed) {
        for (const id of Object.keys(measured)) {
          if (Math.abs(measured[id] - (prev[id] ?? 0)) > 1) {
            changed = true;
            break;
          }
        }
      }
      if (changed) {
        sizesRef.current = measured;
        setSizes(measured);
      }

      const focusId = pendingFocusRef.current;
      if (!focusId) return;
      pendingFocusRef.current = null;

      const layout = computePositions(ids, nodes, measured);
      const position = layout[focusId];
      const node = nodes[focusId];
      if (!position || !node) return;

      const height = measured[focusId] ?? estimateHeight(node.content);
      void setCenter(position.x + NODE_WIDTH / 2, position.y + height / 2, {
        zoom: getZoom(),
        duration: 480,
      });
    };

    const state = useCanvasStore.getState();
    const generating = state.order.some((id) => {
      const status = state.nodes[id]?.status;
      return status === 'PENDING' || status === 'STREAMING';
    });

    // 生成过程中持续重测，节点变高时及时把后面的节点推开
    const interval = generating ? window.setInterval(measure, 400) : null;
    const timers = [window.setTimeout(measure, 80), window.setTimeout(measure, 500)];

    return () => {
      cancelled = true;
      if (interval !== null) window.clearInterval(interval);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [layoutKey, getInternalNode, setCenter, getZoom]);

  const handlePaneClick = useCallback(() => {
    useCanvasStore.getState().select(null);
  }, []);

  return (
    <NodeActionsContext.Provider value={actions}>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        fitView
        minZoom={0.2}
        maxZoom={2}
        nodesConnectable={false}
        nodesDraggable={false}
        proOptions={{ hideAttribution: true }}
        onPaneClick={handlePaneClick}
      >
        <Background
          id="canvas-dots"
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1.5}
          color="#c2cee9"
        />
        <Background
          id="canvas-grid"
          variant={BackgroundVariant.Lines}
          gap={120}
          lineWidth={1}
          color="rgba(99, 102, 241, 0.06)"
        />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable />
      </ReactFlow>
    </NodeActionsContext.Provider>
  );
}

export default function CanvasBoard({ actions }: { actions: NodeActions }) {
  return (
    <ReactFlowProvider>
      <Board actions={actions} />
    </ReactFlowProvider>
  );
}