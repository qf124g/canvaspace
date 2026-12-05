export interface UsageRow {
  model: string;
  promptTokens: number;
  completionTokens: number;
  createdAt: Date;
}

interface UsageBucket {
  requests: number;
  promptTokens: number;
  completionTokens: number;
}

interface ModelUsage extends UsageBucket {
  model: string;
}

interface DailyUsage extends UsageBucket {
  date: string;
}

function formatDate(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// 汇总当前用户的用量：总量、按模型、最近 14 天
export function summarizeUsage(rows: UsageRow[], now = new Date()) {
  const totals = { requests: 0, promptTokens: 0, completionTokens: 0 };
  const modelMap = new Map<string, ModelUsage>();
  const dayMap = new Map<string, DailyUsage>();

  // 先铺满最近 14 天，保证图表日期连续
  const days: string[] = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = formatDate(date);
    days.push(key);
    dayMap.set(key, { date: key, requests: 0, promptTokens: 0, completionTokens: 0 });
  }

  for (const row of rows) {
    totals.requests += 1;
    totals.promptTokens += row.promptTokens;
    totals.completionTokens += row.completionTokens;

    const model = modelMap.get(row.model) ?? {
      model: row.model,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
    };
    model.requests += 1;
    model.promptTokens += row.promptTokens;
    model.completionTokens += row.completionTokens;
    modelMap.set(row.model, model);

    const day = dayMap.get(formatDate(row.createdAt));
    if (day) {
      day.requests += 1;
      day.promptTokens += row.promptTokens;
      day.completionTokens += row.completionTokens;
    }
  }

  const byModel = Array.from(modelMap.values()).sort((a, b) => b.requests - a.requests);
  const daily = days.map((date) => dayMap.get(date) as DailyUsage);
  return { totals, byModel, daily };
}