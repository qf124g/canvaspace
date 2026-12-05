import { createContext, useContext } from 'react';

export interface NodeActions {
  deleteNode: (nodeId: string) => void;
  regenerateNode: (nodeId: string) => void;
  // 停止正在进行的生成
  stopNode: (nodeId: string) => void;
  // 人工审批：通过或驳回助手节点
  decideApproval: (nodeId: string, decision: 'approve' | 'reject', comment?: string) => void;
  // 打开执行链路详情
  showTrace: (nodeId: string) => void;
  // 只读分享页隐藏编辑入口
  readOnly: boolean;
}

// 画布节点操作通过上下文注入，避免把回调塞进 React Flow 的 data
export const NodeActionsContext = createContext<NodeActions | null>(null);

export function useNodeActions() {
  const actions = useContext(NodeActionsContext);
  if (!actions) {
    throw new Error('NodeActionsContext 未初始化');
  }
  return actions;
}