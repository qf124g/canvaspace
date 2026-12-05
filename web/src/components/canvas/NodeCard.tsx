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
            <img src={attachmentUrl(item)} alt={item.filename} />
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

const STATUS_TEXT: Record<string, string> = {
  QUEUED: '等待中',
  PENDING: '生成中',
  STREAMING: '输出中',
  DONE: '完成',
  WAITING_APPROVAL: '待审批',
  REJECTED: '已驳回',
  CANCELLED: '已停止',
  ERROR: '失败',
};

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
    const content = useCanvasStore.getState().nodes[nodeId]?.content ?? '';
    if (!content) {
      message.info('节点内容为空');
      return;
    }
    await navigator.clipboard.writeText(content);
    message.success('已复制 Markdown 原文');
  };

  const generating = status === 'QUEUED' || status === 'PENDING' || status === 'STREAMING';

  const confirmDelete = () => {
    Modal.confirm({
      title: '删除该节点及其子节点？',
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => deleteNode(nodeId),
    });
  };

  const actions: NodeActionItem[] = [
    { key: 'copy', label: '复制', icon: <CopyOutlined />, run: () => void copy() },
    ...(role === 'ASSISTANT' && !readOnly
      ? [
          { key: 'trace', label: '执行详情', icon: <InfoCircleOutlined />, run: () => showTrace(nodeId) },
          ...(generating
            ? [
                {
                  key: 'stop',
                  label: '停止生成',
                  icon: <StopOutlined />,
                  run: () => stopNode(nodeId),
                },
              ]
            : []),
          {
            key: 'regenerate',
            label: status === 'ERROR' || status === 'CANCELLED' ? '重试' : '重新生成',
            icon: <ReloadOutlined />,
            disabled: generating,
            run: () => regenerateNode(nodeId),
          },
        ]
      : []),
    ...(!readOnly && parentId
      ? [{ key: 'delete', label: '删除', icon: <DeleteOutlined />, danger: true, run: confirmDelete }]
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
            {role === 'USER' ? '用户' : '助手'}
          </span>
          {referenced && <span className="node-ref-tag">引用</span>}
          {model && <span className="node-model">{model}</span>}
          {role === 'ASSISTANT' && (
            <span className={`node-status status-${status.toLowerCase()}`}>
              {STATUS_TEXT[status]}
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
                aria-label="更多操作"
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
  const error = useCanvasStore((state) => state.nodes[nodeId]?.error ?? null);
  const attachments = useCanvasStore((state) => state.nodes[nodeId]?.attachments);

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
          <em>排队等待中，前面还有生成任务</em>
        </div>
      )}
      {/* 排队轮到后状态会很快切到输出中，首个 token 到达前继续显示分析提示 */}
      {(status === 'PENDING' || (status === 'STREAMING' && !content)) && (
        <div className="node-pending">
          <span /><span /><span />
          <em>分析并生成中</em>
        </div>
      )}
      {content && <MarkdownView markdown={content} />}
      {status === 'STREAMING' && content && <span className="stream-cursor" />}
      {status === 'ERROR' && <div className="node-error">{error || '生成失败'}</div>}
      {status === 'CANCELLED' && (
        <div className="node-stopped-tip">已停止生成，可点击重试继续</div>
      )}
    </div>
  );
}

// 画布布局变化时 React Flow 会重复传新的 data 对象，这里只按节点 id 比较
export default memo(NodeCard, (prev, next) => prev.data.nodeId === next.data.nodeId);