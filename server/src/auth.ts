import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from './prisma';
import { env } from './env';
import { sendError } from './messages';

// 密码统一使用 bcrypt 哈希
export function hashPassword(password: string) {
  return bcrypt.hash(password, 10);
}

export function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

// 创建登录会话，返回写入 Cookie 的 token
export async function createSession(userId: string) {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + env.sessionTtlMs);
  await prisma.session.create({ data: { token, userId, expiresAt } });
  return { token, expiresAt };
}

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date) {
  reply.setCookie(env.cookieName, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    expires: expiresAt,
  });
}

// 所有业务接口的鉴权前置钩子
export async function authGuard(req: FastifyRequest, reply: FastifyReply) {
  const token = req.cookies[env.cookieName];
  if (!token) {
    return sendError(reply, 401, 'AUTH_UNAUTHORIZED');
  }
  const session = await prisma.session.findUnique({ where: { token } });
  if (!session || session.expiresAt.getTime() < Date.now()) {
    if (session) {
      await prisma.session.delete({ where: { token } }).catch(() => undefined);
    }
    reply.clearCookie(env.cookieName, { path: '/' });
    return sendError(reply, 401, 'AUTH_SESSION_EXPIRED');
  }
  req.userId = session.userId;
}