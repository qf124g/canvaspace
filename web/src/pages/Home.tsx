import { useEffect, useState } from 'react';
import { Button, Input, Spin, message } from 'antd';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { CanvasSummary, ModelOption } from '../api/types';
import { useAuth } from '../auth';
import Composer, { type ComposerPayload } from '../components/Composer';

function formatTime(value: string) {
  const date = new Date(value);
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export default function Home() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [models, setModels] = useState<ModelOption[]>([]);
  const [history, setHistory] = useState<CanvasSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [keyword, setKeyword] = useState('');

  const loadHistory = async (q: string = keyword) => {
    setHistoryLoading(true);
    try {
      const query = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
      setHistory(await api<CanvasSummary[]>(`/api/canvases${query}`));
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    api<ModelOption[]>('/api/models')
      .then(setModels)
      .catch((error) => message.error((error as Error).message));
    void loadHistory();
  }, []);

  const handleSend = async (payload: ComposerPayload) => {
    const created = await api<{ canvas: { id: string } }>('/api/canvases', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    await api(`/api/canvases/${created.canvas.id}/turns`, {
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
      message.error((error as Error).message);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="home-page">
      <header className="home-header">
        <div className="home-brand">Loop Canvas</div>
        <div className="home-user">
          <Button type="text" onClick={() => navigate('/usage')}>
            用量
          </Button>
          <span className="home-user-name">{user?.name || user?.email}</span>
          <Button type="text" onClick={handleLogout}>
            退出
          </Button>
        </div>
      </header>

      <main className="home-main">
        <div className="home-hero">
          <span className="home-eyebrow">AI 画布工作台</span>
          <h1>想聊点什么？</h1>
          <p>一次输入，展开成一张可以继续生长的画布</p>
        </div>

        <Composer
          models={models}
          onSubmit={handleSend}
          placeholder="输入你的想法，或插入图片和文档..."
        />

        <section className="home-history">
          <div className="history-head">
            <span>最近会话</span>
            <Button type="link" onClick={() => loadHistory()} loading={historyLoading}>
              刷新
            </Button>
          </div>

          <Input.Search
            allowClear
            placeholder="搜索会话标题"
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
            <div className="history-empty">{keyword ? '没有匹配的会话' : '还没有会话，从上面开始吧'}</div>
          ) : (
            <div className="history-list">
              {history.map((item) => (
                <div className="history-item" key={item.id}>
                  <button type="button" className="history-main" onClick={() => navigate(`/c/${item.id}`)}>
                    <span className="history-title">{item.title}</span>
                    <span className="history-meta">
                      {item.nodeCount} 个节点 · {formatTime(item.updatedAt)}
                    </span>
                  </button>
                  <Button type="text" danger onClick={() => handleDelete(item.id)}>
                    删除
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