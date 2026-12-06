import { toPng } from 'html-to-image';
import type { CanvasNode } from '../api/types';
import { t } from '../locales';
import { buildExportJson, buildMarkdown, sanitizeFilename } from './exportFormat';

export type ExportFormat = 'markdown' | 'json' | 'png';

export const EXPORT_FORMATS: ExportFormat[] = ['markdown', 'json', 'png'];

// 导出下拉菜单项，画布页与只读分享页共用
export function exportMenuItems() {
  return EXPORT_FORMATS.map((format) => ({ key: format, label: t(`export.${format}`) }));
}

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
    throw new Error(t('export.canvasNotReady'));
  }
  const dataUrl = await toPng(element, {
    backgroundColor: '#f4f7ff',
    pixelRatio: 2,
  });
  triggerDownload(dataUrl, `${filename}.png`);
}