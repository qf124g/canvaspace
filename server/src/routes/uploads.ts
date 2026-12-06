import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import { authGuard } from '../auth';
import { env } from '../env';
import { prisma } from '../prisma';
import { sendError } from '../messages';

// 可直接抽取文本的文件类型
const TEXT_EXT = new Set([
  '.txt', '.md', '.markdown', '.csv', '.json', '.html', '.css',
  '.js', '.ts', '.tsx', '.jsx', '.xml', '.yml', '.yaml', '.log',
]);

const MAX_EXTRACT_CHARS = 20000;

// 按扩展名抽取正文：文本直接解码，PDF 与 Word 走解析库
async function extractText(ext: string, buffer: Buffer) {
  const lower = ext.toLowerCase();

  if (TEXT_EXT.has(lower)) {
    return buffer.toString('utf8').slice(0, MAX_EXTRACT_CHARS);
  }

  if (lower === '.pdf') {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return result.text.replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_EXTRACT_CHARS);
    } finally {
      await parser.destroy();
    }
  }

  if (lower === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    return result.value.trim().slice(0, MAX_EXTRACT_CHARS);
  }

  return null;
}

export async function uploadRoutes(app: FastifyInstance) {
  app.post('/api/uploads', { preHandler: authGuard }, async (req, reply) => {
    const data = await req.file();
    if (!data) {
      return sendError(reply, 400, 'UPLOAD_MISSING_FILE');
    }

    const buffer = await data.toBuffer();
    const ext = path.extname(data.filename) || '';
    const storageKey = `${randomUUID()}${ext}`;
    await fs.promises.writeFile(path.join(env.uploadDir, storageKey), buffer);

    let extractedText: string | null = null;
    try {
      extractedText = await extractText(ext, buffer);
    } catch (error) {
      // 解析失败不阻塞上传，附件仍可预览和下载
      req.log.warn({ err: error, filename: data.filename }, '附件正文抽取失败');
    }

    const attachment = await prisma.attachment.create({
      data: {
        userId: req.userId as string,
        filename: data.filename,
        mimeType: data.mimetype,
        size: buffer.length,
        storageKey,
        extractedText,
      },
    });

    return {
      id: attachment.id,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      size: attachment.size,
      url: `/uploads/${storageKey}`,
    };
  });
}