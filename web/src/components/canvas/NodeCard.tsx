import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  CopyOutlined,
  DeleteOutlined,
  InfoCircleOutlined,
  MoreOutlined,
  ReloadOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { Dropdown, Modal, Tooltip, message } from 'antd';
import MarkdownView from '../MarkdownView';
import { hasMessage, t } from '../../locales';
import { useCanvasStore } from '../../stores/canvasStore';
import { attachmentUrl, type Attachment, type Role } from '../../api/types';
import { useNodeActions } from './actions';
import type { BoardNode } from './types';

// 操作按钮的固定尺寸，用于计算一行能放几个
const ACTION_ICON_SIZE = 24;
const ACTION_GAP = 2;

interface NodeActionItem {
  key: string;
  label: string;
  icon: ReactNode;
  run: () => void;
  disabled?: boolean;
  danger?: boolean;
}

function AttachmentList({ items }: { items: Attachment[] }) {
  if (!items.length) return null;
  return (
    <div className="node-attachments">
      {items.map((item) =>
        item.mimeType.startsWith('image/') ? (
          <a
            key={item.id}
            className="node-image"
            href={attachmentUrl(item)}
            target="_blank"
            rel="noreferrer"
          >
            <img
              src={attachmentUrl(item)}
              alt={item.filename}
              loading="lazy"
              decoding="async"
            />
          </a>
        ) : (
          <a
            key={item.id}
            className="attachment-chip"
            href={attachmentUrl(item)}
            target="_blank"
            rel="noreferrer"
          >
            {item.filename}
          </a>
        ),
      )}
    </div>
  );
}

// 状态文案走 locale；数据库未对 status 做枚举约束，未知值直接原样展示
function statusText(status: string) {
  const key = `node.status.${status}`;
  return hasMessage(key) ? t(key) : status;
}

// 图片节点的提示词保存在 params JSON 中，解析失败时按空处理
function imagePrompt(params: string | null) {
  if (!params) return '';
  try {
    const parsed = JSON.parse(params) as { prompt?: string };
    return parsed.prompt ?? '';
  } catch {
    return '';
  }
}

function NodeCard({ data }: NodeProps<BoardNode>) {
  const nodeId = data.nodeId;
  // 只订阅头部需要的稳定字段，流式正文变化交给 NodeBody 处理
  const role = useCanvasStore((state) => state.nodes[nodeId]?.role);
  const status = useCanvasStore((state) => state.nodes[nodeId]?.status);
  const model = useCanvasStore((state) => state.nodes[nodeId]?.model ?? null);
  const parentId = useCanvasStore((state) => state.nodes[nodeId]?.parentId ?? null);
  const selected = useCanvasStore((state) => state.selectedId === nodeId);
  const referenced = useCanvasStore((state) => state.selectedIds.includes(nodeId));
  const select = useCanvasStore((state) => state.select);
  const toggleRef = useCanvasStore((state) => state.toggleRef);
  const { deleteNode, regenerateNode, stopNode, showTrace, readOnly } = useNodeActions();
  const actionsRef = useRef<HTMLDivElement | null>(null);
  // 记录操作区可用宽度，用于判断是否折叠到更多菜单
  const [actionsWidth, setActionsWidth] = useState<number | null>(null);

  useEffect(() => {
    const el = actionsRef.current;
    if (!el) return;
    const update = () => setActionsWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [nodeId]);

  if (!role || !status) return null;

  const handleClick = (event: React.MouseEvent) => {
    // Cmd/Ctrl + 点击加入或移出引用集合，只读页仅支持选中
    if (!readOnly && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      toggleRef(nodeId);
      return;
    }
    select(nodeId);
  };

  const copy = async () => {
    // 点击时从 store 读取最新内容，避免订阅正文导致头部频繁重渲染
    const node = useCanvasStore.getState().nodes[nodeId];
    const content = node?.kind === 'IMAGE' ? imagePrompt(node.params) : node?.content ?? '';
    if (!content) {
      message.info(t('node.emptyContent'));
      return;
    }
    await navigator.clipboard.writeText(content);
    message.success(t('node.contentCopied'));
  };

  const generating = status === 'QUEUED' || status === 'PENDING' || status === 'STREAMING';

  const confirmDelete = () => {
    Modal.confirm({
      title: t('node.deleteConfirmTitle'),
      okText: t('common.delete'),
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: () => deleteNode(nodeId),
    });
  };

  const actions: NodeActionItem[] = [
    { key: 'copy', label: t('node.action.copy'), icon: <CopyOutlined />, run: () => void copy() },
    ...(role === 'ASSISTANT' && !readOnly
      ? [
          { key: 'trace', label: t('node.action.trace'), icon: <InfoCircleOutlined />, run: () => showTrace(nodeId) },
          ...(generating
            ? [
                {
                  key: 'stop',
                  label: t('node.action.stop'),
                  icon: <StopOutlined />,
                  run: () => stopNode(nodeId),
                },
              ]
            : []),
          {
            key: 'regenerate',
            label:
              status === 'ERROR' || status === 'CANCELLED'
                ? t('node.action.retry')
                : t('node.action.regenerate'),
            icon: <ReloadOutlined />,
            disabled: generating,
            run: () => regenerateNode(nodeId),
          },
        ]
      : []),
    ...(!readOnly && parentId
      ? [
          {
            key: 'delete',
            label: t('common.delete'),
            icon: <DeleteOutlined />,
            danger: true,
            run: confirmDelete,
          },
        ]
      : []),
  ];

  // 一行放不下时预留一个更多按钮，剩余操作收进悬浮菜单
  const capacity =
    actionsWidth === null
      ? actions.length
      : Math.floor((actionsWidth + ACTION_GAP) / (ACTION_ICON_SIZE + ACTION_GAP));
  const visibleCount = capacity >= actions.length ? actions.length : Math.max(0, capacity - 1);
  const visibleActions = actions.slice(0, visibleCount);
  const overflowActions = actions.slice(visibleCount);

  return (
    <div
      className={`node-card ${role === 'USER' ? 'is-user' : 'is-assistant'} ${selected ? 'is-selected' : ''} ${referenced ? 'is-referenced' : ''}`}
      onClick={handleClick}
    >
      <Handle type="target" position={Position.Top} />
      <header className="node-head">
        <div className="node-head-main">
          <span className={`node-role ${role === 'USER' ? 'role-user' : 'role-assistant'}`}>
            {role === 'USER' ? t('node.role.user') : t('node.role.assistant')}
          </span>
          {referenced && <span className="node-ref-tag">{t('node.refTag')}</span>}
          {model && <span className="node-model">{model}</span>}
          {role === 'ASSISTANT' && (
            <span className={`node-status status-${status.toLowerCase()}`}>
              {statusText(status)}
            </span>
          )}
        </div>
        <div className="node-head-actions" ref={actionsRef}>
          {visibleActions.map((action) => (
            <Tooltip key={action.key} title={action.label}>
              <button
                type="button"
                className={`node-action node-action-icon nodrag ${action.danger ? 'node-action-danger' : ''}`}
                disabled={action.disabled}
                aria-label={action.label}
                onClick={(event) => {
                  event.stopPropagation();
                  action.run();
                }}
              >
                {action.icon}
              </button>
            </Tooltip>
          ))}
          {overflowActions.length > 0 && (
            <Dropdown
              trigger={['hover']}
              placement="bottomRight"
              menu={{
                items: overflowActions.map((action) => ({
                  key: action.key,
                  icon: action.icon,
                  label: action.label,
                  danger: action.danger,
                  disabled: action.disabled,
                })),
                onClick: ({ key }) => {
                  overflowActions.find((action) => action.key === key)?.run();
                },
              }}
            >
              <button
                type="button"
                className="node-action node-action-icon nodrag"
                aria-label={t('node.moreActions')}
                onClick={(event) => event.stopPropagation()}
              >
                <MoreOutlined />
              </button>
            </Dropdown>
          )}
        </div>
      </header>

      <NodeBody nodeId={nodeId} role={role} />

      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

// 节点正文随流式增量刷新，独立订阅避免头部操作区和 Tooltip 跟着重渲染
function NodeBody({ nodeId, role }: { nodeId: string; role: Role }) {
  const content = useCanvasStore((state) => state.nodes[nodeId]?.content ?? '');
  const status = useCanvasStore((state) => state.nodes[nodeId]?.status);
  const kind = useCanvasStore((state) => state.nodes[nodeId]?.kind ?? 'TEXT');
  const error = useCanvasStore((state) => state.nodes[nodeId]?.error ?? null);
  const attachments = useCanvasStore((state) => state.nodes[nodeId]?.attachments);

  if (kind === 'IMAGE') {
    const loading = status === 'PENDING' || status === 'STREAMING';
    return (
      <div className="node-body">
        {status === 'QUEUED' && (
          <div className="node-queued">
            <em>{t('node.queuedTip')}</em>
          </div>
        )}
        {loading && (
          <div className="node-pending">
            <span /><span /><span />
            <em>{t('node.imagePendingTip')}</em>
          </div>
        )}
        {attachments && attachments.length > 0 && (
          <div className="node-image-wrap">
            <AttachmentList items={attachments} />
          </div>
        )}
        {status === 'ERROR' && <div className="node-error">{error || t('node.errorFallback')}</div>}
        {status === 'CANCELLED' && (
          <div className="node-stopped-tip">{t('node.cancelledTip')}</div>
        )}
      </div>
    );
  }

  if (role === 'USER') {
    return (
      <div className="node-body">
        {content && <div className="user-text">{content}</div>}
        <AttachmentList items={attachments ?? []} />
      </div>
    );
  }

  return (
    <div className="node-body">
      {status === 'QUEUED' && (
        <div className="node-queued">
          <em>{t('node.queuedTip')}</em>
        </div>
      )}
      {/* 排队轮到后状态会很快切到输出中，首个 token 到达前继续显示分析提示 */}
      {(status === 'PENDING' || (status === 'STREAMING' && !content)) && (
        <div className="node-pending">
          <span /><span /><span />
          <em>{t('node.pendingTip')}</em>
        </div>
      )}
      {content && <MarkdownView markdown={content} streaming={status === 'STREAMING'} />}
      {status === 'STREAMING' && content && <span className="stream-cursor" />}
      {status === 'ERROR' && <div className="node-error">{error || t('node.errorFallback')}</div>}
      {status === 'CANCELLED' && (
        <div className="node-stopped-tip">{t('node.cancelledTip')}</div>
      )}
    </div>
  );
}

// 画布布局变化时 React Flow 会重复传新的 data 对象，这里只按节点 id 比较
export default memo(NodeCard, (prev, next) => prev.data.nodeId === next.data.nodeId);