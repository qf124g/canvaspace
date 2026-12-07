export type Role = 'USER' | 'ASSISTANT';
export type NodeKind = 'TEXT' | 'IMAGE';
export type NodeStatus = 'QUEUED' | 'PENDING' | 'STREAMING' | 'DONE' | 'WAITING_APPROVAL' | 'REJECTED' | 'CANCELLED' | 'ERROR';

export interface Attachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  storageKey: string;
}

export interface CanvasNode {
  id: string;
  canvasId: string;
  parentId: string | null;
  role: Role;
  kind: NodeKind;
  content: string;
  // 图片节点的生成参数 JSON 字符串
  params: string | null;
  status: NodeStatus;
  model: string | null;
  error: string | null;
  positionX: number | null;
  positionY: number | null;
  // 该助手节点的输出需要人工审批
  requireApproval: boolean;
  attachments: Attachment[];
}

export interface CanvasSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  nodeCount: number;
}

export interface CanvasDetail {
  canvas: {
    id: string;
    title: string;
    shareToken: string | null;
    createdAt: string;
    updatedAt: string;
  };
  nodes: CanvasNode[];
}

export interface SharedCanvasDetail {
  canvas: {
    title: string;
    createdAt: string;
    updatedAt: string;
  };
  nodes: CanvasNode[];
}

export interface UsageBucket {
  requests: number;
  promptTokens: number;
  completionTokens: number;
}

export interface UsageSummary {
  totals: UsageBucket;
  byModel: Array<UsageBucket & { model: string }>;
  daily: Array<UsageBucket & { date: string }>;
}

export interface ModelOption {
  id: string;
  label: string;
}

export type TraceStatus = 'RUNNING' | 'SUCCESS' | 'CANCELLED' | 'ERROR';

// 助手节点一次生成的执行链路记录
export interface GenerationTrace {
  id: string;
  nodeId: string;
  model: string;
  status: TraceStatus;
  promptTokens: number;
  completionTokens: number;
  contextNodeIds: string[];
  referenceCount: number;
  contextBuiltAt: string | null;
  requestStartedAt: string | null;
  firstTokenAt: string | null;
  completedAt: string | null;
  error: string | null;
}

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface Approval {
  id: string;
  nodeId: string;
  status: ApprovalStatus;
  comment: string | null;
  decidedAt: string | null;
}

export interface NodeTraceDetail {
  trace: GenerationTrace | null;
  approval: Approval | null;
}

// 附件统一走后端的静态目录
export function attachmentUrl(attachment: Attachment) {
  return `/uploads/${attachment.storageKey}`;
}