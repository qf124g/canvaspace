import { useEffect, useState } from 'react';
import { Alert, Descriptions, Drawer, Empty, Spin, Tag, Timeline } from 'antd';
import { api } from '../../api/client';
import type {
  ApprovalStatus,
  NodeTraceDetail,
  TraceStatus,
} from '../../api/types';

interface TraceDrawerProps {
  nodeId: string | null;
  open: boolean;
  onClose: () => void;
}

const TRACE_STATUS: Record<TraceStatus, { text: string; color: string }> = {
  RUNNING: { text: '进行中', color: 'processing' },
  SUCCESS: { text: '成功', color: 'success' },
  CANCELLED: { text: '已停止', color: 'default' },
  ERROR: { text: '失败', color: 'error' },
};

const APPROVAL_STATUS: Record<ApprovalStatus, { text: string; color: string }> = {
  PENDING: { text: '待审批', color: 'warning' },
  APPROVED: { text: '已通过', color: 'success' },
  REJECTED: { text: '已驳回', color: 'error' },
};

// 时间只展示到秒，方便对照各阶段
function formatTime(value: string | null) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(value));
}

function diffMs(from: string | null, to: string | null) {
  if (!from || !to) return null;
  return new Date(to).getTime() - new Date(from).getTime();
}

function formatDuration(ms: number | null) {
  if (ms === null) return '-';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export default function TraceDrawer({ nodeId, open, onClose }: TraceDrawerProps) {
  const [detail, setDetail] = useState<NodeTraceDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !nodeId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetail(null);

    api<NodeTraceDetail>(`/api/nodes/${nodeId}/trace`)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((reason) => {
        if (!cancelled) setError((reason as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, nodeId]);

  const trace = detail?.trace ?? null;
  const approval = detail?.approval ?? null;
  const status = trace ? TRACE_STATUS[trace.status] : null;
  const totalMs = trace ? diffMs(trace.contextBuiltAt, trace.completedAt) : null;

  const timelineItems = trace
    ? [
        { key: 'context', label: '上下文组装完成', time: trace.contextBuiltAt },
        { key: 'request', label: '发起模型请求', time: trace.requestStartedAt },
        { key: 'first', label: '收到首个 token', time: trace.firstTokenAt },
        { key: 'done', label: '生成结束', time: trace.completedAt },
      ].map((step) => ({
        key: step.key,
        color:
          step.time === null ? 'gray' : trace.status === 'ERROR' && step.key === 'done' ? 'red' : 'green',
        children: (
          <div className="trace-step">
            <span className="trace-step-label">{step.label}</span>
            <span className="trace-step-time">
              {formatTime(step.time)}
              {step.time && ` · 累计 ${formatDuration(diffMs(trace.contextBuiltAt, step.time))}`}
            </span>
          </div>
        ),
      }))
    : [];

  return (
    <Drawer title="执行详情" width={440} open={open} onClose={onClose} destroyOnClose>
      {loading ? (
        <div className="trace-loading">
          <Spin />
        </div>
      ) : error ? (
        <Alert type="error" showIcon message={error} />
      ) : !trace ? (
        <Empty description="暂无执行记录" />
      ) : (
        <div className="trace-body">
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label="状态">
              <Tag color={status?.color}>{status?.text}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="模型">{trace.model || '-'}</Descriptions.Item>
            <Descriptions.Item label="上下文节点">{trace.contextNodeIds.length} 个</Descriptions.Item>
            <Descriptions.Item label="引用节点">{trace.referenceCount} 个</Descriptions.Item>
            <Descriptions.Item label="输入 token">{trace.promptTokens}</Descriptions.Item>
            <Descriptions.Item label="输出 token">{trace.completionTokens}</Descriptions.Item>
            <Descriptions.Item label="总耗时">{formatDuration(totalMs)}</Descriptions.Item>
          </Descriptions>

          {trace.error && (
            <Alert className="trace-error" type="error" showIcon message={trace.error} />
          )}

          <div className="trace-section-title">执行时间线</div>
          <Timeline className="trace-timeline" items={timelineItems} />

          {approval && (
            <>
              <div className="trace-section-title">人工审批</div>
              <Descriptions column={1} size="small" bordered>
                <Descriptions.Item label="审批状态">
                  <Tag color={APPROVAL_STATUS[approval.status as ApprovalStatus].color}>
                    {APPROVAL_STATUS[approval.status as ApprovalStatus].text}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="审批意见">{approval.comment || '-'}</Descriptions.Item>
                <Descriptions.Item label="决策时间">{formatTime(approval.decidedAt)}</Descriptions.Item>
              </Descriptions>
            </>
          )}
        </div>
      )}
    </Drawer>
  );
}