import { PrismaClient } from '@prisma/client';

// 全局共用同一个 Prisma 实例
export const prisma = new PrismaClient();