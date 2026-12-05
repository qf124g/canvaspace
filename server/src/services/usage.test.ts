import { describe, expect, it } from 'vitest';
import { summarizeUsage, type UsageRow } from './usage';

function makeRow(partial: Partial<UsageRow> & { createdAt: Date }): UsageRow {
  return {
    model: 'model-a',
    promptTokens: 10,
    completionTokens: 20,
    ...partial,
  };
}

describe('summarizeUsage', () => {
  it('汇总总量、按模型分组并按日期落到最近 14 天', () => {
    const now = new Date(2026, 11, 4, 12, 0, 0);
    const rows = [
      makeRow({ createdAt: new Date(2026, 11, 4, 9, 0, 0) }),
      makeRow({
        model: 'model-b',
        promptTokens: 5,
        completionTokens: 8,
        createdAt: new Date(2026, 11, 4, 10, 0, 0),
      }),
      makeRow({
        promptTokens: 1,
        completionTokens: 2,
        createdAt: new Date(2026, 10, 20, 10, 0, 0),
      }),
    ];

    const result = summarizeUsage(rows, now);

    expect(result.totals).toEqual({
      requests: 3,
      promptTokens: 16,
      completionTokens: 30,
    });
    expect(result.byModel).toEqual([
      { model: 'model-a', requests: 2, promptTokens: 11, completionTokens: 22 },
      { model: 'model-b', requests: 1, promptTokens: 5, completionTokens: 8 },
    ]);

    expect(result.daily).toHaveLength(14);
    expect(result.daily[0].date).toBe('2026-11-21');
    expect(result.daily[13]).toEqual({
      date: '2026-12-04',
      requests: 2,
      promptTokens: 15,
      completionTokens: 28,
    });
    // 超出 14 天的记录仍计入总量和模型统计，但不进入每日图表
    expect(result.daily.some((day) => day.date === '2026-10-20')).toBe(false);
  });

  it('没有记录时返回连续 14 天的零值', () => {
    const now = new Date(2026, 11, 4, 12, 0, 0);
    const result = summarizeUsage([], now);

    expect(result.totals).toEqual({ requests: 0, promptTokens: 0, completionTokens: 0 });
    expect(result.byModel).toEqual([]);
    expect(result.daily).toHaveLength(14);
    expect(result.daily.every((day) => day.requests === 0)).toBe(true);
    expect(result.daily[13].date).toBe('2026-12-04');
  });
});