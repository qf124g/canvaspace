import { describe, expect, it } from 'vitest';
import { resolveTargetModels } from './turns';

describe('resolveTargetModels', () => {
  it('未开启对比时使用单个模型', () => {
    expect(resolveTargetModels('model-a', undefined)).toEqual({
      ok: true,
      targetModels: ['model-a'],
    });
  });

  it('对比模式去重、去空后保留多个模型', () => {
    expect(resolveTargetModels('model-a', ['model-a', 'model-b', 'model-b', '  '])).toEqual({
      ok: true,
      targetModels: ['model-a', 'model-b'],
    });
  });

  it('对比模型少于 2 个时返回错误', () => {
    expect(resolveTargetModels('model-a', ['model-a', ' '])).toEqual({
      ok: false,
      code: 'TURN_COMPARE_MODEL_COUNT',
      error: '对比模型数量需为 2-4 个',
    });
  });

  it('对比模型超过 4 个时返回错误', () => {
    expect(resolveTargetModels('model-a', ['a', 'b', 'c', 'd', 'e'])).toEqual({
      ok: false,
      code: 'TURN_COMPARE_MODEL_COUNT',
      error: '对比模型数量需为 2-4 个',
    });
  });

  it('没有可用模型时返回错误', () => {
    expect(resolveTargetModels('', [])).toEqual({
      ok: false,
      code: 'TURN_MODEL_REQUIRED',
      error: '请选择模型',
    });
  });
});