import type { FastifyInstance } from 'fastify';
import { prisma } from '../prisma';
import { authGuard, createSession, hashPassword, setSessionCookie, verifyPassword } from '../auth';
import { env } from '../env';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function publicUser(user: { id: string; email: string; name: string | null }) {
  return { id: user.id, email: user.email, name: user.name };
}

interface AuthBody {
  email?: string;
  password?: string;
  name?: string;
}

export async function authRoutes(app: FastifyInstance) {
  // 注册
  app.post('/api/auth/register', async (req, reply) => {
    const body = (req.body ?? {}) as AuthBody;
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';

    if (!EMAIL_RE.test(email)) {
      return reply.code(400).send({ message: '邮箱格式不正确' });
    }
    if (password.length < 6) {
      return reply.code(400).send({ message: '密码至少 6 位' });
    }
    const exists = await prisma.user.findUnique({ where: { email } });
    if (exists) {
      return reply.code(409).send({ message: '邮箱已注册' });
    }

    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hashPassword(password),
        name: body.name?.trim() || null,
      },
    });
    const { token, expiresAt } = await createSession(user.id);
    setSessionCookie(reply, token, expiresAt);
    return { user: publicUser(user) };
  });

  // 登录
  app.post('/api/auth/login', async (req, reply) => {
    const body = (req.body ?? {}) as AuthBody;
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return reply.code(401).send({ message: '邮箱或密码错误' });
    }
    const { token, expiresAt } = await createSession(user.id);
    setSessionCookie(reply, token, expiresAt);
    return { user: publicUser(user) };
  });

  // 退出
  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[env.cookieName];
    if (token) {
      await prisma.session.deleteMany({ where: { token } });
    }
    reply.clearCookie(env.cookieName, { path: '/' });
    return { ok: true };
  });

  // 当前用户
  app.get('/api/auth/me', { preHandler: authGuard }, async (req, reply) => {
    const user = await prisma.user.findUnique({ where: { id: req.userId as string } });
    if (!user) {
      return reply.code(401).send({ message: '用户不存在' });
    }
    return { user: publicUser(user) };
  });
}