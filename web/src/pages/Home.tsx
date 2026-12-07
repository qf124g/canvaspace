import { useEffect, useState } from 'react';
import { Button, Input, Spin, message } from 'antd';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { t } from '../locales';
import { formatDateTime } from '../utils/datetime';
import type { CanvasSummary, ModelOption } from '../api/types';
import { useAuth } from '../auth';
import Composer, { type ComposerPayload } from '../components/Composer';

export default function Home() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [models, setModels] = useState<ModelOption[]>([]);
  const [imageModels, setImageModels] = useState<ModelOption[]>([]);
  const [history, setHistory] = useState<CanvasSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [keyword, setKeyword] = useState('');

  const loadHistory = async (q: string = keyword) => {
    setHistoryLoading(true);
    try {
      const query = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
      setHistory(await api<CanvasSummary[]>(`/api/canvases${query}`));
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    api<ModelOption[]>('/api/models')
      .then(setModels)
      .catch((error) => message.error(errorMessage(error)));
    api<ModelOption[]>('/api/image-models')
      .then(setImageModels)
      .catch(() => undefined);
    void loadHistory();
  }, []);

  const handleSend = async (payload: ComposerPayload) => {
    const created = await api<{ canvas: { id: string } }>('/api/canvases', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    const endpoint = payload.mode === 'image' ? 'images' : 'turns';
    await api(`/api/canvases/${created.canvas.id}/${endpoint}`, {
      method: 'POST',
      body: JSON.stringify({ parentId: null, ...payload }),
    });
    navigate(`/c/${created.canvas.id}`);
  };

  const handleDelete = async (id: string) => {
    try {
      await api(`/api/canvases/${id}`, { method: 'DELETE' });
      await loadHistory();
    } catch (error) {
      message.error(errorMessage(error));
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="home-page">
      <header className="home-header">
        <div className="home-brand">{t('brand.name')}</div>
        <div className="home-user">
          <Button type="text" onClick={() => navigate('/usage')}>
            {t('home.usage')}
          </Button>
          <span className="home-user-name">{user?.name || user?.email}</span>
          <Button type="text" onClick={handleLogout}>
            {t('home.logout')}
          </Button>
        </div>
      </header>

      <main className="home-main">
        <div className="home-hero">
          <span className="home-eyebrow">{t('home.eyebrow')}</span>
          <h1>{t('home.heroTitle')}</h1>
          <p>{t('home.heroSubtitle')}</p>
        </div>

        <Composer
          models={models}
          imageModels={imageModels}
          onSubmit={handleSend}
          placeholder={t('home.composerPlaceholder')}
        />

        <section className="home-history">
          <div className="history-head">
            <span>{t('home.historyTitle')}</span>
            <Button type="link" onClick={() => loadHistory()} loading={historyLoading}>
              {t('home.refresh')}
            </Button>
          </div>

          <Input.Search
            allowClear
            placeholder={t('home.searchPlaceholder')}
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              if (!event.target.value) void loadHistory('');
            }}
            onSearch={(value) => {
              setKeyword(value);
              void loadHistory(value);
            }}
          />

          {historyLoading && history.length === 0 ? (
            <div className="history-empty">
              <Spin />
            </div>
          ) : history.length === 0 ? (
            <div className="history-empty">{keyword ? t('home.historyEmptySearch') : t('home.historyEmpty')}</div>
          ) : (
            <div className="history-list">
              {history.map((item) => (
                <div className="history-item" key={item.id}>
                  <button type="button" className="history-main" onClick={() => navigate(`/c/${item.id}`)}>
                    <span className="history-title">{item.title}</span>
                    <span className="history-meta">
                      {t('home.historyMeta', { count: item.nodeCount, time: formatDateTime(item.updatedAt) })}
                    </span>
                  </button>
                  <Button type="text" danger onClick={() => handleDelete(item.id)}>
                    {t('common.delete')}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}