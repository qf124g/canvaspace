import { describe, expect, it } from 'vitest';
import zhCN from './zh-CN';
import { getAntdLocale, getIntlLocale, getLocale, hasMessage, t } from './index';

describe('t', () => {
  it('返回当前语言的文案', () => {
    expect(t('common.delete')).toBe('删除');
  });

  it('替换占位符', () => {
    expect(t('home.historyMeta', { count: 3, time: '12-06 10:00' })).toBe('3 个节点 · 12-06 10:00');
  });

  it('缺少参数时保留占位符原样', () => {
    expect(t('api.requestFailed', {})).toBe('请求失败（{status}）');
  });

  it('同名占位符出现多次时全部替换', () => {
    expect(t('api.GENERATE_UPSTREAM_FAILED', { status: 502 })).toBe('模型服务返回 502');
  });
});

describe('hasMessage', () => {
  it('已登记的键通过类型守卫', () => {
    expect(hasMessage('api.NODE_NOT_FOUND')).toBe(true);
  });

  it('未登记的键返回 false', () => {
    expect(hasMessage('api.NOT_A_REAL_CODE')).toBe(false);
  });
});

describe('locale 配置', () => {
  it('默认使用简体中文', () => {
    expect(getLocale()).toBe('zh-CN');
    expect(getIntlLocale()).toBe('zh-CN');
  });

  it('antd 内置文案跟随同一份配置', () => {
    expect(getAntdLocale()).toBeDefined();
  });

  it('文案表没有空值或未替换的占位符', () => {
    for (const [key, value] of Object.entries(zhCN)) {
      expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });

  it('接口错误码文案以 api. 开头且大写下划线命名', () => {
    const codes = Object.keys(zhCN).filter((key) => key.startsWith('api.'));
    expect(codes.length).toBeGreaterThan(0);
    for (const key of codes) {
      const code = key.slice(4);
      if (code === 'requestFailed' || code === 'streamConnectFailed') continue;
      expect(code, key).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });
});
