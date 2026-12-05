import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Dropdown, Input, Modal, Spin, message } from 'antd';
import { api } from '../api/client';
import { streamNode } from '../api/sse';
import type { CanvasDetail, CanvasNode, ModelOption } from '../api/types';
import { useCanvasStore } from '../stores/canvasStore';
import CanvasBoard from '../components/canvas/CanvasBoard';
import TraceDrawer from '../components/canvas/TraceDrawer';
import Composer, { type ComposerPayload } from '../components/Composer';
import { exportCanvas, type ExportFormat } from '../utils/export';

const EXPORT_ITEMS = [
  { key: 'markdown', label: 'Markdown' },
  { key: 'json', label: 'JSON' },
  { key: 'png', label: 'PNG（当前视图）' },
];

export default function CanvasPage() {
  const { canvasId } = useParams();
  const navigate = useNavigate();
  const [models, setModels] = useState<ModelOption[]>([]);
  const [title, setTitle] = useState('画布');
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  // 执行详情抽屉当前查看的节点
  const [traceNodeId, setTraceNodeId] = useState<string | null>(null);
  // 只订阅角色这类稳定字段，流式正文变化不触发页面重渲染
  const selectedRole = useCanvasStore((state) => {
    const id = state.selectedId;
    return id ? state.nodes[id]?.role ?? null : null;
  });
  const selectedIds = useCanvasStore((state) => state.selectedIds);
  const cleanupRef = useRef<Map<string, () => void>>(new Map());

  const startStream = useCallback((nodeId: string) => {
    if (cleanupRef.current.has(nodeId)) return;

    // 增量先缓存，按屏幕刷新节奏合并提交，约 30fps
    let pending: string[] = [];
    let frame: number | null = null;
    let nextAllowed = 0;

    const flush = () => {
      frame = null;
      if (!pending.length) return;
      const text = pending.join('');
      pending = [];
      useCanvasStore.getState().appendContent(nodeId, text);
    };

    const tick = (now: number) => {
      if (now < nextAllowed) {
        frame = requestAnimationFrame(tick);
        return;
      }
      nextAllowed = now + 32;
      flush();
    };

    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(tick);
    };

    const cancelFrame = () => {
      if (frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
    };

    const cleanup = streamNode(nodeId, {
      onSnapshot: (content) => {
        cancelFrame();
        pending = [];
        useCanvasStore.getState().setContent(nodeId, content);
      },
      onStatus: (status) => {
        useCanvasStore.getState().setStatus(nodeId, status);
      },
      onDelta: (text) => {
        pending.push(text);
        schedule();
      },
      onDone: (content, status) => {
        cancelFrame();
        pending = [];
        useCanvasStore.getState().setContent(nodeId, content);
        useCanvasStore.getState().setStatus(nodeId, status);
        cleanupRef.current.delete(nodeId);
      },
      onCancelled: (content) => {
        cancelFrame();
        pending = [];
        // 停止后保留已输出的内容
        if (content) useCanvasStore.getState().setContent(nodeId, content);
        useCanvasStore.getState().setStatus(nodeId, 'CANCELLED');
        cleanupRef.current.delete(nodeId);
      },
      onError: (reason) => {
        cancelFrame();
        if (pending.length) {
          useCanvasStore.getState().appendContent(nodeId, pending.join(''));
          pending = [];
        }
        useCanvasStore.getState().setStatus(nodeId, 'ERROR', reason);
        cleanupRef.current.delete(nodeId);
      },
    });

    cleanupRef.current.set(nodeId, () => {
      cancelFrame();
      cleanup();
    });
  }, []);

  useEffect(() => {
    if (!canvasId) return;
    useCanvasStore.getState().reset();
    let cancelled = false;
    setLoading(true);

    Promise.all([api<CanvasDetail>(`/api/canvases/${canvasId}`), api<ModelOption[]>('/api/models')])
      .then(([detail, modelList]) => {
        if (cancelled) return;
        setTitle(detail.canvas.title);
        setShareToken(detail.canvas.shareToken ?? null);
        setModels(modelList);
        useCanvasStore.getState().setCanvas(detail.nodes);

        const last = detail.nodes[detail.nodes.length - 1];
        if (last) useCanvasStore.getState().select(last.id);

        for (const node of detail.nodes) {
          if (
            node.role === 'ASSISTANT' &&
            (node.status === 'QUEUED' || node.status === 'PENDING' || node.status === 'STREAMING')
          ) {
            startStream(node.id);
          }
        }
      })
      .catch((reason) => setError((reason as Error).message))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      cleanupRef.current.forEach((cleanup) => cleanup());
      cleanupRef.current.clear();
    };
  }, [canvasId, startStream]);

  const handleSend = async (payload: ComposerPayload) => {
    if (!canvasId) return;
    const parentId = useCanvasStore.getState().selectedId;
    if (!parentId) {
      message.warning('请先选择一个节点');
      return;
    }

    // 父节点本身已在祖先链上，无需重复引用
    const referenceNodeIds = payload.referenceNodeIds.filter((id) => id !== parentId);
    const result = await api<{ userNode: CanvasNode; assistantNodes: CanvasNode[]; canvasTitle: string }>(
      `/api/canvases/${canvasId}/turns`,
      { method: 'POST', body: JSON.stringify({ parentId, ...payload, referenceNodeIds }) },
    );
    useCanvasStore.getState().addNodes([result.userNode, ...result.assistantNodes]);
    const focus = result.assistantNodes[result.assistantNodes.length - 1] ?? result.userNode;
    useCanvasStore.getState().select(focus.id);
    useCanvasStore.getState().clearRefs();
    setTitle(result.canvasTitle);
    for (const node of result.assistantNodes) {
      startStream(node.id);
    }
  };

  const handleDeleteNode = useCallback(async (nodeId: string) => {
    try {
      const result = await api<{ deletedIds: string[] }>(`/api/nodes/${nodeId}`, {
        method: 'DELETE',
      });
      for (const id of result.deletedIds) {
        cleanupRef.current.get(id)?.();
        cleanupRef.current.delete(id);
      }
      useCanvasStore.getState().removeNodes(result.deletedIds);
    } catch (reason) {
      message.error((reason as Error).message);
    }
  }, []);

  const handleRegenerateNode = useCallback(
    async (nodeId: string) => {
      try {
        await api(`/api/nodes/${nodeId}/regenerate`, { method: 'POST' });
        cleanupRef.current.get(nodeId)?.();
        cleanupRef.current.delete(nodeId);
        useCanvasStore.getState().resetNode(nodeId);
        startStream(nodeId);
      } catch (reason) {
        message.error((reason as Error).message);
      }
    },
    [startStream],
  );

  // 停止生成：通知服务端中止上游请求，同时断开本地订阅
  const handleStopNode = useCallback(async (nodeId: string) => {
    try {
      await api(`/api/nodes/${nodeId}/stop`, { method: 'POST' });
    } catch (reason) {
      message.error((reason as Error).message);
      return;
    }
    cleanupRef.current.get(nodeId)?.();
    cleanupRef.current.delete(nodeId);
    useCanvasStore.getState().setStatus(nodeId, 'CANCELLED');
  }, []);

  const handleDecideApproval = useCallback(
    async (nodeId: string, decision: 'approve' | 'reject', comment?: string) => {
      try {
        const result = await api<{ node: CanvasNode }>(`/api/nodes/${nodeId}/approval`, {
          method: 'POST',
          body: JSON.stringify({ decision, comment }),
        });
        useCanvasStore.getState().setStatus(nodeId, result.node.status);
        message.success(decision === 'approve' ? '已通过审批' : '已驳回');
      } catch (reason) {
        message.error((reason as Error).message);
      }
    },
    [],
  );

  const handleShowTrace = useCallback((nodeId: string) => setTraceNodeId(nodeId), []);

  const nodeActions = useMemo(
    () => ({
      deleteNode: handleDeleteNode,
      regenerateNode: handleRegenerateNode,
      stopNode: (nodeId: string) => {
        void handleStopNode(nodeId);
      },
      decideApproval: (nodeId: string, decision: 'approve' | 'reject', comment?: string) => {
        void handleDecideApproval(nodeId, decision, comment);
      },
      showTrace: handleShowTrace,
      readOnly: false,
    }),
    [handleDeleteNode, handleRegenerateNode, handleStopNode, handleDecideApproval, handleShowTrace],
  );

  const shareLink = shareToken ? `${window.location.origin}/s/${shareToken}` : '';

  const enableShare = async () => {
    if (!canvasId || sharing) return;
    setSharing(true);
    try {
      const result = await api<{ token: string }>(`/api/canvases/${canvasId}/share`, {
        method: 'POST',
      });
      setShareToken(result.token);
    } catch (reason) {
      message.error((reason as Error).message);
    } finally {
      setSharing(false);
    }
  };

  const disableShare = async () => {
    if (!canvasId || sharing) return;
    setSharing(true);
    try {
      await api(`/api/canvases/${canvasId}/share`, { method: 'DELETE' });
      setShareToken(null);
    } catch (reason) {
      message.error((reason as Error).message);
    } finally {
      setSharing(false);
    }
  };

  const copyShareLink = async () => {
    if (!shareLink) return;
    await navigator.clipboard.writeText(shareLink);
    message.success('链接已复制');
  };

  const handleExport = async (format: ExportFormat) => {
    try {
      const state = useCanvasStore.getState();
      await exportCanvas(format, title, state.nodes, state.order);
    } catch (reason) {
      message.error((reason as Error).message);
    }
  };

  const saveTitle = async () => {
    if (!canvasId) return;
    const next = draftTitle.trim();
    if (!next || next === title) {
      setDraftTitle(title);
      setEditingTitle(false);
      return;
    }
    try {
      await api(`/api/canvases/${canvasId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: next }),
      });
      setTitle(next);
    } catch (reason) {
      message.error((reason as Error).message);
    } finally {
      setEditingTitle(false);
    }
  };

  if (loading) {
    return (
      <div className="app-loading">
        <Spin />
      </div>
    );
  }

  if (error) {
    return (
      <div className="app-loading">
        <div className="error-box">
          <span>{error}</span>
          <Button onClick={() => navigate('/')}>返回首页</Button>
        </div>
      </div>
    );
  }

  // 引用节点名称在选中时取一次快照即可，避免流式增量刷新整页
  const references = selectedIds
    .map((id) => {
      const node = useCanvasStore.getState().nodes[id];
      if (!node) return null;
      const text = (node.content || '空节点').replace(/\s+/g, ' ').slice(0, 12);
      return { id, label: text };
    })
    .filter((item): item is { id: string; label: string } => item !== null);

  return (
    <div className="canvas-page">
      <header className="canvas-header">
        <Button type="text" onClick={() => navigate('/')}>
          返回
        </Button>
        {editingTitle ? (
          <Input
            className="canvas-title-input"
            value={draftTitle}
            autoFocus
            maxLength={60}
            onChange={(event) => setDraftTitle(event.target.value)}
            onPressEnter={() => void saveTitle()}
            onBlur={() => void saveTitle()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setDraftTitle(title);
                setEditingTitle(false);
              }
            }}
          />
        ) : (
          <div
            className="canvas-title"
            title="点击编辑标题"
            onClick={() => {
              setDraftTitle(title);
              setEditingTitle(true);
            }}
          >
            {title}
          </div>
        )}
        <div className="canvas-hint">
          {selectedRole ? `已选节点 · ${selectedRole === 'USER' ? '用户' : '助手'}` : '点击节点后可继续对话'}
          {selectedIds.length > 0 && ` · 已引用 ${selectedIds.length} 个`}
        </div>
        <div className="canvas-header-actions">
          <Dropdown
            trigger={['click']}
            menu={{
              items: EXPORT_ITEMS,
              onClick: ({ key }) => void handleExport(key as ExportFormat),
            }}
          >
            <Button type="text">导出</Button>
          </Dropdown>
          <Button type="text" onClick={() => setShareOpen(true)}>
            分享
          </Button>
        </div>
      </header>

      <div className="canvas-board">
        <CanvasBoard actions={nodeActions} />
        <div className="canvas-composer">
          <Composer
            models={models}
            onSubmit={handleSend}
            compact
            disabled={!selectedRole}
            references={references}
            onRemoveReference={(id) => useCanvasStore.getState().toggleRef(id)}
            placeholder={selectedRole ? '基于所选节点继续输入，Cmd/Ctrl + 点击节点可引用' : '请先在画布上选择一个节点'}
          />
        </div>
      </div>

      <Modal
        title="分享画布"
        open={shareOpen}
        onCancel={() => setShareOpen(false)}
        footer={null}
      >
        {shareToken ? (
          <div className="share-body">
            <p className="share-tip">任何拿到链接的人都可以只读查看这张画布。</p>
            <div className="share-link-row">
              <Input readOnly value={shareLink} onFocus={(event) => event.target.select()} />
              <Button type="primary" onClick={() => void copyShareLink()}>
                复制链接
              </Button>
            </div>
            <Button type="text" danger loading={sharing} onClick={() => void disableShare()}>
              关闭分享
            </Button>
          </div>
        ) : (
          <div className="share-body">
            <p className="share-tip">开启后可生成只读链接，无需登录即可查看。</p>
            <Button type="primary" loading={sharing} onClick={() => void enableShare()}>
              开启分享
            </Button>
          </div>
        )}
      </Modal>

      <TraceDrawer
        nodeId={traceNodeId}
        open={Boolean(traceNodeId)}
        onClose={() => setTraceNodeId(null)}
      />
    </div>
  );
}