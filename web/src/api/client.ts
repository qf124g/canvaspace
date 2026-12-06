import { hasMessage, t } from '../locales';

export class ApiError extends Error {
  status: number;
  // 服务端返回的稳定错误码，前端可据此本地化文案
  code: string | null;

  constructor(message: string, status: number, code?: string | null) {
    super(message);
    this.status = status;
    this.code = code ?? null;
  }
}

// 统一请求封装：默认携带 Cookie，非 2xx 抛出可读错误
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    credentials: 'include',
    ...options,
    headers,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiError(
      data?.message ?? t('api.requestFailed', { status: response.status }),
      response.status,
      data?.code,
    );
  }

  return (await response.json()) as T;
}

// 优先用错误码取本地文案，缺失时回退到服务端下发的 message
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code) {
    const key = `api.${error.code}`;
    if (hasMessage(key)) return t(key);
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
