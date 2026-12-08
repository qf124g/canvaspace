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
  type NodeChange,
  type NodeTypes,
} from '@xyflow/react';
import { useCanvasStore } from '../../stores/canvasStore';
import NodeCard from './NodeCard';
import { NodeActionsContext, type NodeActions } from './actions';
import { computePositions, estimateHeight, NODE_WIDTH } from './layout';
import type { BoardNode } from './types';

const nodeTypes: NodeTypes = { canvasNode: NodeCard };
// 节点过多时缩略图本身也会成为渲染负担，超过阈值先隐藏
const MINIMAP_MAX_NODES = 60;

function Board({ actions }: { actions: NodeActions }) {
  const { fitView, setCenter, getZoom, getInternalNode } = useReactFlow();
  const hasFit = useRef(false);
  const initializedRef = useRef(false);
  const prevOrderRef = useRef<string[]>([]);
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const sizesRef = useRef<Record<string, number>>({});
  const pendingFocusRef = useRef<string | null>(null);

  const order = useCanvasStore((state) => state.order);
  // 结构键只包含节点与父节点关系，状态变化不再触发全量布局
  const structureKey = useMemo(() => {
    const { nodes } = useCanvasStore.getState();
    return order.map((id) => `${id}:${nodes[id]?.parentId ?? ''}`).join('|');
  }, [order]);
  // 只有连线动画依赖生成状态，单独订阅避免影响布局与节点
  const streamingKey = useCanvasStore((state) =>
    state.order.filter((id) => state.nodes[id]?.status === 'STREAMING').join('|'),
  );

  const positions = useMemo(() => {
    const { order: ids, nodes } = useCanvasStore.getState();
    return computePositions(ids, nodes, sizes);
  }, [structureKey, sizes]);

  const rfNodes = useMemo<BoardNode[]>(() => {
    const { order: ids, nodes } = useCanvasStore.getState();
    return ids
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
  }, [structureKey, positions, sizes]);

  const rfEdges = useMemo<Edge[]>(() => {
    const { order: ids, nodes } = useCanvasStore.getState();
    const edges: Edge[] = [];
    for (const id of ids) {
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
  }, [structureKey, streamingKey]);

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

  // 新节点定位到视口中心，等它自己的实测高度就绪后才执行
  const focusPending = useCallback(
    (heights: Record<string, number>) => {
      const focusId = pendingFocusRef.current;
      if (!focusId) return;
      pendingFocusRef.current = null;

      const { order: ids, nodes } = useCanvasStore.getState();
      const position = computePositions(ids, nodes, heights)[focusId];
      const node = nodes[focusId];
      if (!position || !node) return;

      const height = heights[focusId] ?? estimateHeight(node.content);
      void setCenter(position.x + NODE_WIDTH / 2, position.y + height / 2, {
        zoom: getZoom(),
        duration: 480,
      });
    },
    [setCenter, getZoom],
  );

  const applyHeights = useCallback(
    (measured: Record<string, number>) => {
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
      focusPending(measured);
    },
    [focusPending],
  );

  // 兜底全量重测：读取 React Flow 内部节点的实测高度，修正长回复导致的节点重叠
  // 公共 getNodes 不保证带 measured，只有内部节点才有真实尺寸
  const measureAll = useCallback(() => {
    const { order: ids } = useCanvasStore.getState();
    const measured: Record<string, number> = {};
    for (const id of ids) {
      const height = getInternalNode(id)?.measured?.height;
      if (height) measured[id] = height;
    }
    applyHeights(measured);
  }, [getInternalNode, applyHeights]);

  // 生成过程中节点高度随流式内容增长，React Flow 会派发 dimensions 变更，
  // 事件驱动即可及时把后面的节点推开，不需要定时轮询
  const handleNodesChange = useCallback(
    (changes: NodeChange<BoardNode>[]) => {
      let changed = false;
      for (const change of changes) {
        if (change.type !== 'dimensions') continue;
        const height = change.dimensions?.height;
        if (!height) continue;
        if (Math.abs((sizesRef.current[change.id] ?? 0) - height) > 1) {
          sizesRef.current = { ...sizesRef.current, [change.id]: height };
          changed = true;
        }
      }
      if (!changed) return;
      setSizes(sizesRef.current);
      focusPending(sizesRef.current);
    },
    [focusPending],
  );

  useEffect(() => {
    // 订阅前已完成测量的节点不会再派发事件，挂载与结构变化时补测一次
    const timers = [window.setTimeout(measureAll, 80), window.setTimeout(measureAll, 500)];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [structureKey, streamingKey, measureAll]);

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
        // 只渲染视口内的节点，节点数量增长后显著降低渲染与 DOM 压力
        onlyRenderVisibleElements
        proOptions={{ hideAttribution: true }}
        onNodesChange={handleNodesChange}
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
        {order.length > 0 && order.length <= MINIMAP_MAX_NODES && <MiniMap pannable zoomable />}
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