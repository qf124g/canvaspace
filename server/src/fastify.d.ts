import 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    // 鉴权中间件解析出的当前用户 id
    userId: string | null;
  }
}