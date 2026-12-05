import { toPng } from 'html-to-image';
import type { CanvasNode } from '../api/types';
import { buildExportJson, buildMarkdown, sanitizeFilename } from './exportFormat';

export type ExportFormat = 'markdown' | 'json' | 'png';

function triggerDownload(url: string, filename: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
}

function downloadText(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 导出画布：Markdown / JSON / PNG（当前视图）
export async function exportCanvas(
  format: ExportFormat,
  title: string,
  nodes: Record<string, CanvasNode>,
  order: string[],
) {
  const filename = sanitizeFilename(title);

  if (format === 'markdown') {
    downloadText(buildMarkdown(title, nodes, order), `${filename}.md`, 'text/markdown;charset=utf-8');
    return;
  }

  if (format === 'json') {
    const payload = buildExportJson(title, nodes, order, new Date().toISOString());
    downloadText(JSON.stringify(payload, null, 2), `${filename}.json`, 'application/json;charset=utf-8');
    return;
  }

  const element = document.querySelector('.react-flow') as HTMLElement | null;
  if (!element) {
    throw new Error('画布尚未准备好');
  }
  const dataUrl = await toPng(element, {
    backgroundColor: '#f4f7ff',
    pixelRatio: 2,
  });
  triggerDownload(dataUrl, `${filename}.png`);
}