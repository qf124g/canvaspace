import { getIntlLocale } from '../locales';

// 会话列表用的短时间：月-日 时:分
export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat(getIntlLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value));
}

// 执行链路用的时钟时间：只到秒，方便对照各阶段
export function formatClock(value: string | null) {
  if (!value) return null;
  return new Intl.DateTimeFormat(getIntlLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(value));
}
