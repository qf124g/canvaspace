import { msg, type MessageCode } from '../messages';

export type ResolveTargetModelsResult =
  | { ok: true; targetModels: string[] }
  | { ok: false; code: MessageCode; error: string };

// 多模型对比：去重后要求 2-4 个；未开启对比时使用单个模型
export function resolveTargetModels(
  model: string | undefined,
  models: string[] | undefined,
): ResolveTargetModelsResult {
  const requestedModels = Array.from(
    new Set((models ?? []).map((item) => item.trim()).filter(Boolean)),
  );
  if (requestedModels.length > 0 && (requestedModels.length < 2 || requestedModels.length > 4)) {
    return { ok: false, code: 'TURN_COMPARE_MODEL_COUNT', error: msg('TURN_COMPARE_MODEL_COUNT') };
  }

  const targetModels = requestedModels.length > 0 ? requestedModels : [model ?? ''];
  if (!targetModels[0]) {
    return { ok: false, code: 'TURN_MODEL_REQUIRED', error: msg('TURN_MODEL_REQUIRED') };
  }
  return { ok: true, targetModels };
}
