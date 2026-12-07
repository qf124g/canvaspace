import type { FastifyReply } from 'fastify';

// 服务端产出的全部用户可见文案集中在此，接口同时返回稳定 code，
// 前端可以按 code 覆盖为自己的语言，缺失时回退到这里的 message
export const messages = {
  AUTH_UNAUTHORIZED: '未登录',
  AUTH_SESSION_EXPIRED: '登录已过期',
  AUTH_USER_NOT_FOUND: '用户不存在',
  AUTH_EMAIL_INVALID: '邮箱格式不正确',
  AUTH_PASSWORD_TOO_SHORT: '密码至少 6 位',
  AUTH_EMAIL_TAKEN: '邮箱已注册',
  AUTH_CREDENTIALS_INVALID: '邮箱或密码错误',

  CANVAS_NOT_FOUND: '画布不存在',
  CANVAS_TITLE_EMPTY: '标题不能为空',
  CANVAS_DEFAULT_TITLE: '新画布',
  SHARE_NOT_FOUND: '分享不存在或已关闭',

  NODE_NOT_FOUND: '节点不存在',
  NODE_ROOT_UNDELETABLE: '根节点不能删除',
  NODE_POSITION_INVALID: '坐标无效',
  NODE_STREAM_FORBIDDEN: '只有助手节点可以生成',
  NODE_REGENERATE_FORBIDDEN: '只有助手节点可以重新生成',
  NODE_STOP_FORBIDDEN: '只有助手节点可以停止生成',
  NODE_NO_ACTIVE_GENERATION: '该节点没有正在进行的生成',

  APPROVAL_DECISION_INVALID: '审批决定无效',
  APPROVAL_NOT_PENDING: '该节点不在待审批状态',

  UPLOAD_MISSING_FILE: '缺少文件',
  LLM_UNAVAILABLE: '模型服务不可用',

  TURN_EMPTY_CONTENT: '请输入内容或选择附件',
  TURN_PARENT_NOT_FOUND: '父节点不存在',
  TURN_MODEL_REQUIRED: '请选择模型',
  TURN_COMPARE_MODEL_COUNT: '对比模型数量需为 2-4 个',

  IMAGE_PROMPT_EMPTY: '请输入图片提示词',
  IMAGE_MODEL_REQUIRED: '请选择图片模型',
  IMAGE_NODE_ONLY: '该节点不是图片节点',
  IMAGE_SERVICE_FAILED: '图片生成失败',

  GENERATE_FAILED: '生成失败',
  GENERATE_TIMEOUT: '生成超时，请重试',
  GENERATE_STOPPED: '已停止生成',
  GENERATE_UPSTREAM_FAILED: '模型服务返回 {status}',
  GENERATE_UPSTREAM_FAILED_DETAIL: '模型服务返回 {status}：{detail}',

  // 拼装模型上下文时给引用节点加的小标题，会进入 prompt
  PROMPT_REF_USER_NODE: '用户节点',
  PROMPT_REF_ASSISTANT_NODE: '助手节点',
} as const;

export type MessageCode = keyof typeof messages;
export type MessageParams = Record<string, string | number>;

export function msg(code: MessageCode, params?: MessageParams): string {
  const template: string = messages[code];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    name in params ? String(params[name]) : match,
  );
}

export function errorPayload(code: MessageCode, params?: MessageParams) {
  return { code, message: msg(code, params) };
}

export function sendError(
  reply: FastifyReply,
  status: number,
  code: MessageCode,
  params?: MessageParams,
) {
  return reply.code(status).send(errorPayload(code, params));
}
