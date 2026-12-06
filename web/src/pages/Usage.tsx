import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Spin, Statistic, Table, message } from 'antd';
import type { TableProps } from 'antd';
import { api, errorMessage } from '../api/client';
import { t } from '../locales';
import type { UsageSummary } from '../api/types';

type ModelRow = UsageSummary['byModel'][number];

// 列标题走 locale，因此每次渲染时构造
function buildColumns(): TableProps<ModelRow>['columns'] {
  return [
    { title: t('usage.model'), dataIndex: 'model', key: 'model' },
    { title: t('usage.requests'), dataIndex: 'requests', key: 'requests', align: 'right' },
    { title: t('usage.promptTokens'), dataIndex: 'promptTokens', key: 'promptTokens', align: 'right' },
    {
      title: t('usage.completionTokens'),
      dataIndex: 'completionTokens',
      key: 'completionTokens',
      align: 'right',
    },
    {
      title: t('usage.totalTokens'),
      key: 'total',
      align: 'right',
      render: (_, row) => row.promptTokens + row.completionTokens,
    },
  ];
}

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
      .catch((reason) => message.error(errorMessage(reason)))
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
        <div className="home-brand">{t('brand.name')}</div>
        <Button type="text" onClick={() => navigate('/')}>
          {t('common.backHome')}
        </Button>
      </header>

      <main className="usage-main">
        <div className="usage-head">
          <h1>{t('usage.title')}</h1>
          <p>{t('usage.subtitle')}</p>
        </div>

        {loading || !data ? (
          <div className="usage-loading">
            <Spin />
          </div>
        ) : (
          <>
            <div className="usage-cards">
              <div className="usage-card">
                <Statistic title={t('usage.totalRequests')} value={data.totals.requests} />
              </div>
              <div className="usage-card">
                <Statistic title={t('usage.promptTokens')} value={data.totals.promptTokens} />
              </div>
              <div className="usage-card">
                <Statistic title={t('usage.completionTokens')} value={data.totals.completionTokens} />
              </div>
            </div>

            <section className="usage-section">
              <h2>{t('usage.dailyTitle')}</h2>
              <div className="usage-daily">
                {data.daily.map((day) => (
                  <div
                    className="usage-day"
                    key={day.date}
                    title={t('usage.dayTooltip', {
                      date: day.date,
                      requests: day.requests,
                      tokens: day.promptTokens + day.completionTokens,
                    })}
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
              <h2>{t('usage.modelTitle')}</h2>
              <Table<ModelRow>
                rowKey="model"
                columns={buildColumns()}
                dataSource={data.byModel}
                pagination={false}
                size="middle"
                locale={{ emptyText: t('usage.empty') }}
              />
            </section>
          </>
        )}
      </main>
    </div>
  );
}