import type { FastifyInstance } from 'fastify';
import { prisma } from '../prisma';
import { authGuard, createSession, hashPassword, setSessionCookie, verifyPassword } from '../auth';
import { env } from '../env';
import { sendError } from '../messages';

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
      return sendError(reply, 400, 'AUTH_EMAIL_INVALID');
    }
    if (password.length < 6) {
      return sendError(reply, 400, 'AUTH_PASSWORD_TOO_SHORT');
    }
    const exists = await prisma.user.findUnique({ where: { email } });
    if (exists) {
      return sendError(reply, 409, 'AUTH_EMAIL_TAKEN');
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
      return sendError(reply, 401, 'AUTH_CREDENTIALS_INVALID');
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
      return sendError(reply, 401, 'AUTH_USER_NOT_FOUND');
    }
    return { user: publicUser(user) };
  });
}