import antdZhCN from 'antd/locale/zh_CN';
import zhCN from './zh-CN';

export type Locale = 'zh-CN';
export type MessageKey = keyof typeof zhCN;
export type MessageParams = Record<string, string | number>;

// 新增语言时在这里登记一份文案表，TS 会校验键是否与 zh-CN 完全一致
const catalogs: Record<Locale, Record<MessageKey, string>> = { 'zh-CN': zhCN };
// antd 组件内置文案（分页、空状态等）跟随同一份 locale 配置
const antdCatalogs: Record<Locale, typeof antdZhCN> = { 'zh-CN': antdZhCN };
// Intl 使用的 BCP-47 标签，日期与数字格式跟随同一份 locale 配置
const intlLocales: Record<Locale, string> = { 'zh-CN': 'zh-CN' };

const FALLBACK_LOCALE: Locale = 'zh-CN';

let current: Locale = FALLBACK_LOCALE;

export function getLocale(): Locale {
  return current;
}

export function setLocale(locale: Locale) {
  current = locale;
}

export function getAntdLocale() {
  return antdCatalogs[current];
}

export function getIntlLocale() {
  return intlLocales[current];
}

// 运行时拼出来的键（例如接口错误码）先判定存在性，再交给 t
export function hasMessage(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(catalogs[current], key);
}

export function t(key: MessageKey, params?: MessageParams): string {
  const template = catalogs[current][key] ?? catalogs[FALLBACK_LOCALE][key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    name in params ? String(params[name]) : match,
  );
}
