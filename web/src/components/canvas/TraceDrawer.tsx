import { useEffect, useState } from 'react';
import { Alert, Descriptions, Drawer, Empty, Spin, Tag, Timeline } from 'antd';
import { api, errorMessage } from '../../api/client';
import { hasMessage, t } from '../../locales';
import { formatClock } from '../../utils/datetime';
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

const TRACE_STATUS_COLOR: Record<TraceStatus, string> = {
  RUNNING: 'processing',
  SUCCESS: 'success',
  CANCELLED: 'default',
  ERROR: 'error',
};

const APPROVAL_STATUS_COLOR: Record<ApprovalStatus, string> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'error',
};

// 状态文案走 locale，未知状态原样展示
function statusLabel(prefix: 'trace.status' | 'trace.approval', value: string) {
  const key = `${prefix}.${value}`;
  return hasMessage(key) ? t(key) : value;
}

function formatTime(value: string | null) {
  return formatClock(value) ?? t('common.empty');
}

function diffMs(from: string | null, to: string | null) {
  if (!from || !to) return null;
  return new Date(to).getTime() - new Date(from).getTime();
}

function formatDuration(ms: number | null) {
  if (ms === null) return t('common.empty');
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
        if (!cancelled) setError(errorMessage(reason));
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
  const statusColor = trace ? TRACE_STATUS_COLOR[trace.status] : undefined;
  const totalMs = trace ? diffMs(trace.contextBuiltAt, trace.completedAt) : null;

  const timelineItems = trace
    ? [
        { key: 'context', label: t('trace.step.context'), time: trace.contextBuiltAt },
        { key: 'request', label: t('trace.step.request'), time: trace.requestStartedAt },
        { key: 'first', label: t('trace.step.firstToken'), time: trace.firstTokenAt },
        { key: 'done', label: t('trace.step.done'), time: trace.completedAt },
      ].map((step) => ({
        key: step.key,
        color:
          step.time === null ? 'gray' : trace.status === 'ERROR' && step.key === 'done' ? 'red' : 'green',
        children: (
          <div className="trace-step">
            <span className="trace-step-label">{step.label}</span>
            <span className="trace-step-time">
              {formatTime(step.time)}
              {step.time &&
                t('trace.stepElapsed', {
                  duration: formatDuration(diffMs(trace.contextBuiltAt, step.time)),
                })}
            </span>
          </div>
        ),
      }))
    : [];

  return (
    <Drawer title={t('trace.title')} width={440} open={open} onClose={onClose} destroyOnClose>
      {loading ? (
        <div className="trace-loading">
          <Spin />
        </div>
      ) : error ? (
        <Alert type="error" showIcon message={error} />
      ) : !trace ? (
        <Empty description={t('trace.empty')} />
      ) : (
        <div className="trace-body">
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label={t('trace.field.status')}>
              <Tag color={statusColor}>
                {statusLabel('trace.status', trace.status)}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label={t('trace.field.model')}>
              {trace.model || t('common.empty')}
            </Descriptions.Item>
            <Descriptions.Item label={t('trace.field.contextNodes')}>
              {t('trace.nodeCount', { count: trace.contextNodeIds.length })}
            </Descriptions.Item>
            <Descriptions.Item label={t('trace.field.referenceNodes')}>
              {t('trace.nodeCount', { count: trace.referenceCount })}
            </Descriptions.Item>
            <Descriptions.Item label={t('trace.field.promptTokens')}>
              {trace.promptTokens}
            </Descriptions.Item>
            <Descriptions.Item label={t('trace.field.completionTokens')}>
              {trace.completionTokens}
            </Descriptions.Item>
            <Descriptions.Item label={t('trace.field.duration')}>
              {formatDuration(totalMs)}
            </Descriptions.Item>
          </Descriptions>

          {trace.error && (
            <Alert className="trace-error" type="error" showIcon message={trace.error} />
          )}

          <div className="trace-section-title">{t('trace.timelineTitle')}</div>
          <Timeline className="trace-timeline" items={timelineItems} />

          {approval && (
            <>
              <div className="trace-section-title">{t('trace.approvalTitle')}</div>
              <Descriptions column={1} size="small" bordered>
                <Descriptions.Item label={t('trace.field.approvalStatus')}>
                  <Tag color={APPROVAL_STATUS_COLOR[approval.status as ApprovalStatus]}>
                    {statusLabel('trace.approval', approval.status)}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label={t('trace.field.approvalComment')}>
                  {approval.comment || t('common.empty')}
                </Descriptions.Item>
                <Descriptions.Item label={t('trace.field.approvalDecidedAt')}>
                  {formatTime(approval.decidedAt)}
                </Descriptions.Item>
              </Descriptions>
            </>
          )}
        </div>
      )}
    </Drawer>
  );
}