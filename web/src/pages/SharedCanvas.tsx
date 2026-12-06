import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, Dropdown, Spin, message } from 'antd';
import { api, errorMessage } from '../api/client';
import { t } from '../locales';
import type { SharedCanvasDetail } from '../api/types';
import { useCanvasStore } from '../stores/canvasStore';
import CanvasBoard from '../components/canvas/CanvasBoard';
import { exportCanvas, exportMenuItems, type ExportFormat } from '../utils/export';

export default function SharedCanvas() {
  const { token } = useParams();
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    useCanvasStore.getState().reset();
    let cancelled = false;
    setLoading(true);

    api<SharedCanvasDetail>(`/api/share/${token}`)
      .then((detail) => {
        if (cancelled) return;
        setTitle(detail.canvas.title);
        useCanvasStore.getState().setCanvas(detail.nodes);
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
  }, [token]);

  // 分享页只读，节点操作不生效
  const actions = useMemo(
    () => ({
      deleteNode: () => undefined,
      regenerateNode: () => undefined,
      stopNode: () => undefined,
      decideApproval: () => undefined,
      showTrace: () => undefined,
      readOnly: true,
    }),
    [],
  );

  const handleExport = async (format: ExportFormat) => {
    try {
      const state = useCanvasStore.getState();
      await exportCanvas(format, title, state.nodes, state.order);
    } catch (reason) {
      message.error(errorMessage(reason));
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
        </div>
      </div>
    );
  }

  return (
    <div className="canvas-page">
      <header className="canvas-header">
        <span className="shared-brand">{t('brand.name')}</span>
        <div className="canvas-title shared-title">{title}</div>
        <span className="shared-tag">{t('shared.readOnlyTag')}</span>
        <Dropdown
          trigger={['click']}
          menu={{
            items: exportMenuItems(),
            onClick: ({ key }) => void handleExport(key as ExportFormat),
          }}
        >
          <Button type="text">{t('common.export')}</Button>
        </Dropdown>
      </header>

      <div className="canvas-board">
        <CanvasBoard actions={actions} />
      </div>
    </div>
  );
}