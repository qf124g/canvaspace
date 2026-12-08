import fs from 'node:fs';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { env } from './env';
import { authRoutes } from './routes/auth';
import { canvasRoutes } from './routes/canvases';
import { nodeRoutes } from './routes/nodes';
import { uploadRoutes } from './routes/uploads';
import { modelRoutes } from './routes/models';
import { usageRoutes } from './routes/usage';
import { imageRoutes } from './routes/images';
import { resumePendingGenerations } from './services/stream';

async function main() {
  const app = Fastify({ logger: true, bodyLimit: 2 * 1024 * 1024 });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024 } });

  fs.mkdirSync(env.uploadDir, { recursive: true });
  await app.register(fastifyStatic, { root: env.uploadDir, prefix: '/uploads/' });

  await app.register(authRoutes);
  await app.register(canvasRoutes);
  await app.register(nodeRoutes);
  await app.register(uploadRoutes);
  await app.register(modelRoutes);
  await app.register(usageRoutes);
  await app.register(imageRoutes);

  app.get('/api/health', async () => ({ ok: true }));

  await app.listen({ port: env.port, host: '127.0.0.1' });
  console.log(`server listening on http://127.0.0.1:${env.port}`);
  // 恢复上次进程退出时仍在排队或生成中的任务
  void resumePendingGenerations().catch((error) => {
    console.error('[生成恢复] 失败', error);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});