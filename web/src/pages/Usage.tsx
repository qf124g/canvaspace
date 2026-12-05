import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Spin, Statistic, Table, message } from 'antd';
import type { TableProps } from 'antd';
import { api } from '../api/client';
import type { UsageSummary } from '../api/types';

type ModelRow = UsageSummary['byModel'][number];

const columns: TableProps<ModelRow>['columns'] = [
  { title: '模型', dataIndex: 'model', key: 'model' },
  { title: '请求数', dataIndex: 'requests', key: 'requests', align: 'right' },
  { title: '输入 token', dataIndex: 'promptTokens', key: 'promptTokens', align: 'right' },
  { title: '输出 token', dataIndex: 'completionTokens', key: 'completionTokens', align: 'right' },
  {
    title: '合计 token',
    key: 'total',
    align: 'right',
    render: (_, row) => row.promptTokens + row.completionTokens,
  },
];

export default function Usage() {
  const navigate = useNavigate();
  const [data, setData] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api<UsageSummary>('/api/usage/summary')
      .then((summary) => {
        if (!cancelled) setData(summary);
      })
      .catch((reason) => message.error((reason as Error).message))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const maxRequests = Math.max(1, ...(data?.daily.map((day) => day.requests) ?? []));

  return (
    <div className="usage-page">
      <header className="home-header">
        <div className="home-brand">Loop Canvas</div>
        <Button type="text" onClick={() => navigate('/')}>
          返回首页
        </Button>
      </header>

      <main className="usage-main">
        <div className="usage-head">
          <h1>用量统计</h1>
          <p>token 为模型服务按字符估算的数值，仅供参考。</p>
        </div>

        {loading || !data ? (
          <div className="usage-loading">
            <Spin />
          </div>
        ) : (
          <>
            <div className="usage-cards">
              <div className="usage-card">
                <Statistic title="生成请求数" value={data.totals.requests} />
              </div>
              <div className="usage-card">
                <Statistic title="输入 token" value={data.totals.promptTokens} />
              </div>
              <div className="usage-card">
                <Statistic title="输出 token" value={data.totals.completionTokens} />
              </div>
            </div>

            <section className="usage-section">
              <h2>最近 14 天请求数</h2>
              <div className="usage-daily">
                {data.daily.map((day) => (
                  <div
                    className="usage-day"
                    key={day.date}
                    title={`${day.date}：${day.requests} 次请求，${day.promptTokens + day.completionTokens} tokens`}
                  >
                    <div className="usage-bar-wrap">
                      <div
                        className="usage-bar"
                        style={{ height: `${Math.max(4, (day.requests / maxRequests) * 100)}%` }}
                      />
                    </div>
                    <span className="usage-day-label">{day.date.slice(5)}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="usage-section">
              <h2>按模型统计</h2>
              <Table<ModelRow>
                rowKey="model"
                columns={columns}
                dataSource={data.byModel}
                pagination={false}
                size="middle"
                locale={{ emptyText: '暂无用量记录' }}
              />
            </section>
          </>
        )}
      </main>
    </div>
  );
}