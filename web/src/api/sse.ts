import { t } from '../locales';
import type { Attachment, NodeStatus } from './types';

export interface StreamHandlers {
  onSnapshot: (content: string, attachments?: Attachment[]) => void;
  // 服务端调度状态变化：排队中、待生成、输出中
  onStatus: (status: NodeStatus) => void;
  onDelta: (text: string) => void;
  // 结束事件带上最终节点状态，可能为 DONE 或 WAITING_APPROVAL
  onDone: (content: string, status: NodeStatus, attachments?: Attachment[]) => void;
  // 生成被主动停止，保留已输出的部分内容
  onCancelled: (content: string) => void;
  onError: (message: string) => void;
}

function parseEvent(block: string): { event: string; data: any } | null {
  let event = 'message';
  let dataText = '';
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataText += line.slice(5).trim();
    }
  }
  if (!dataText) return null;
  try {
    return { event, data: JSON.parse(dataText) };
  } catch {
    return null;
  }
}

// 用 fetch 手动解析 SSE，返回取消函数
export function streamNode(nodeId: string, handlers: StreamHandlers) {
  const controller = new AbortController();

  const run = async () => {
    try {
      const response = await fetch(`/api/nodes/${nodeId}/stream`, {
        credentials: 'include',
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => null);
        handlers.onError(data?.message ?? t('api.streamConnectFailed', { status: response.status }));
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let raw = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

        let index = raw.indexOf('\n\n');
        while (index >= 0) {
          const block = raw.slice(0, index);
          raw = raw.slice(index + 2);
          index = raw.indexOf('\n\n');

          const parsed = parseEvent(block);
          if (!parsed) continue;

          if (parsed.event === 'snapshot') {
            handlers.onSnapshot(
              String(parsed.data.content ?? ''),
              Array.isArray(parsed.data.attachments) ? parsed.data.attachments : undefined,
            );
          } else if (parsed.event === 'status') {
            handlers.onStatus(parsed.data.status as NodeStatus);
          } else if (parsed.event === 'delta') {
            handlers.onDelta(String(parsed.data.text ?? ''));
          } else if (parsed.event === 'done') {
            handlers.onDone(
              String(parsed.data.content ?? ''),
              parsed.data.status as NodeStatus,
              Array.isArray(parsed.data.attachments) ? parsed.data.attachments : undefined,
            );
          } else if (parsed.event === 'cancelled') {
            handlers.onCancelled(String(parsed.data.content ?? ''));
          } else if (parsed.event === 'error') {
            handlers.onError(String(parsed.data.message ?? t('api.GENERATE_FAILED')));
          }
        }
      }
    } catch (error) {
      if ((error as Error).name === 'AbortError') return;
      handlers.onError((error as Error).message);
    }
  };

  void run();
  return () => controller.abort();
}