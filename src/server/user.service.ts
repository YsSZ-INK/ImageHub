import bcrypt from "bcryptjs";
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/api";
import { getMailer } from "@/lib/mailer";
import { getStorageFor, getLocalStorage } from "@/lib/storage";
import { processAndStoreAvatar } from "@/lib/image";
import { localUsageOf } from "@/server/storage-stats";
import { invalidateImageView } from "@/server/image.service";
import type { User } from "@prisma/client";
import type { z } from "zod";
import type {
  registerSchema,
  profileSchema,
  changePasswordSchema,
  requestResetSchema,
  resetPasswordSchema,
} from "@/lib/validation";

const SITE_URL = () => process.env.SITE_URL ?? "http://localhost:3000";

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

// 常量时间字符串比较：避免 SETUP_TOKEN 逐字符比较的时序侧信道
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// ============ 注册 ============
export async function registerUser(input: z.infer<typeof registerSchema>): Promise<User> {
  const email = input.email.toLowerCase();
  const existsEmail = await prisma.user.findUnique({ where: { email } });
  const existsName = await prisma.user.findUnique({ where: { name: input.name } });
  // 邮箱与用户名合并为同一条文案：分开提示等于提供了精确探测
  // 「某邮箱是否已注册」的接口（账号枚举，可为钓鱼/撞库提供素材）
  if (existsEmail || existsName) throw new AppError("邮箱或用户名已被占用", 409);

  // 首注册门控：部署方设置 SETUP_TOKEN 后，空库首次注册（将自动成为超级管理员）
  // 必须携带匹配令牌，防止公网部署后注册入口被陌生人抢先占用；
  // 非空库忽略该字段（正常注册不受影响），未设置环境变量则不启用门控。
  // 校验放在 bcrypt.hash 之前：否则未授权请求也能触发一次昂贵的哈希（CPU DoS 放大）
  const first = (await prisma.user.count()) === 0;
  const setupToken = process.env.SETUP_TOKEN;
  if (first && setupToken && !safeEqual(input.setupToken ?? "", setupToken)) {
    throw new AppError("本站已启用初始化保护：首次注册需携带与 SETUP_TOKEN 一致的 setupToken 字段", 403);
  }
  const passwordHash = await bcrypt.hash(input.password, 12);

  // 首个注册用户自动成为超级管理员（站长，生产环境无 seed 时用于引导）；后续管理员由其在用户管理中设置。
  // 角色判定与写入放在同一事务内，并在事务末尾复核超管数量：并发首注册导致出现多个超管时，
  // 后提交的事务主动回滚（单实例 SQLite 本身串行写；多实例 PostgreSQL 下该复核可挡住绝大多数竞态）
  const user = await prisma.$transaction(async (tx) => {
    const stillFirst = (await tx.user.count()) === 0;
    const role = stillFirst ? "SUPERADMIN" : "USER";
    const created = await tx.user.create({
      data: { email, name: input.name, passwordHash, role },
    });
    if (role === "SUPERADMIN") {
      const supers = await tx.user.count({ where: { role: "SUPERADMIN" } });
      if (supers > 1) throw new AppError("初始化正在进行，请稍后重试", 409);
    }
    return created;
  });
  await sendVerifyEmail(user);
  return user;
}

// ============ 邮箱验证 ============
async function createToken(userId: string, type: "EMAIL_VERIFY" | "PASSWORD_RESET", ttlMs: number) {
  const token = randomBytes(32).toString("hex");
  await prisma.token.deleteMany({ where: { userId, type } });
  await prisma.token.create({
    data: { userId, type, token: hashToken(token), expiresAt: new Date(Date.now() + ttlMs) },
  });
  return token;
}

export async function sendVerifyEmail(user: User) {
  if (user.emailVerified) throw new AppError("邮箱已验证", 400);
  const token = await createToken(user.id, "EMAIL_VERIFY", 24 * 3600_000);
  const link = `${SITE_URL()}/verify-email?token=${token}`;
  await (await getMailer()).send(user.email, "ImageHub 邮箱验证", `请在 24 小时内点击链接完成验证：\n${link}`);
}

export async function verifyEmail(token: string) {
  const row = await prisma.token.findUnique({
    where: { token: hashToken(token) },
    include: { user: true },
  });
  if (!row || row.type !== "EMAIL_VERIFY") throw new AppError("链接无效", 400);
  if (row.usedAt) throw new AppError("链接已使用", 400);
  if (row.expiresAt < new Date()) throw new AppError("链接已过期，请重新发送", 400);
  await prisma.$transaction([
    prisma.user.update({ where: { id: row.userId }, data: { emailVerified: new Date() } }),
    prisma.token.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
  ]);
}

// ============ 找回密码 ============
export async function requestPasswordReset(input: z.infer<typeof requestResetSchema>) {
  const user = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
  // 无论是否存在都静默成功，避免邮箱枚举
  if (!user) return;
  const token = await createToken(user.id, "PASSWORD_RESET", 3600_000);
  const link = `${SITE_URL()}/reset-password?token=${token}`;
  await (await getMailer()).send(user.email, "ImageHub 重置密码", `请在 1 小时内点击链接重置密码：\n${link}`);
}

export async function resetPassword(input: z.infer<typeof resetPasswordSchema>) {
  const row = await prisma.token.findUnique({
    where: { token: hashToken(input.token) },
    include: { user: true },
  });
  if (!row || row.type !== "PASSWORD_RESET") throw new AppError("链接无效", 400);
  if (row.usedAt) throw new AppError("链接已使用", 400);
  if (row.expiresAt < new Date()) throw new AppError("链接已过期", 400);
  const passwordHash = await bcrypt.hash(input.password, 12);
  await prisma.$transaction([
    // 重置成功后递增 tokenVersion，吊销该用户全部旧 JWT 会话
    prisma.user.update({ where: { id: row.userId }, data: { passwordHash, tokenVersion: { increment: 1 } } }),
    prisma.token.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
  ]);
}

// ============ 个人中心 ============
export async function updateProfile(user: User, input: z.infer<typeof profileSchema>): Promise<User> {
  if (input.name && input.name !== user.name) {
    const exists = await prisma.user.findUnique({ where: { name: input.name } });
    if (exists) throw new AppError("用户名已被占用", 409);
  }
  return prisma.user.update({
    where: { id: user.id },
    data: { name: input.name, avatarUrl: input.avatarUrl },
  });
}

export async function changePassword(user: User, input: z.infer<typeof changePasswordSchema>) {
  const valid = await bcrypt.compare(input.currentPassword, user.passwordHash);
  if (!valid) throw new AppError("当前密码不正确", 400);
  const passwordHash = await bcrypt.hash(input.newPassword, 12);
  // 改密后递增 tokenVersion，吊销该用户全部旧 JWT 会话（其他设备需重新登录）
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash, tokenVersion: { increment: 1 } },
  });
}

export async function updateAvatar(user: User, buf: Buffer): Promise<User> {
  await processAndStoreAvatar(buf, user.id);
  const avatarUrl = `/api/avatars/${user.id}?v=${Date.now()}`;
  return prisma.user.update({ where: { id: user.id }, data: { avatarUrl } });
}

export async function getAvatar(userId: string): Promise<{ buf: Buffer; contentType: string } | null> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.avatarUrl) return null;
  try {
    // 头像固定存本地磁盘
    const buf = await (await getLocalStorage()).get(`avatars/${userId}.webp`);
    return { buf, contentType: "image/webp" };
  } catch {
    return null;
  }
}

// ============ 账号注销：级联删除图片、相册与存储对象 ============
export async function deleteAccount(user: User) {
  const images = await prisma.image.findMany({ where: { userId: user.id } });
  // 按记录的实际存放位置分组删除（不同图片可能存放在不同驱动）
  const byDriver = new Map<string, string[]>();
  for (const i of images) {
    const keys = byDriver.get(i.storage) ?? [];
    keys.push(i.storageKey, ...(i.thumbKey ? [i.thumbKey] : []));
    byDriver.set(i.storage, keys);
  }
  await prisma.user.delete({ where: { id: user.id } }); // 级联删除 Image/Album/Token
  await invalidateImageView(...images.map((i) => i.id)).catch(() => {}); // 失效直链缓存（尽力而为）
  // 存储删除放事务外，尽力而为
  for (const [driver, keys] of byDriver) {
    const storage = await getStorageFor(driver).catch(() => null);
    if (!storage) continue;
    await Promise.allSettled(keys.map((k) => storage.delete(k)));
  }
  const local = await getLocalStorage();
  await local.delete(`avatars/${user.id}.webp`).catch(() => {});
}

export async function publicUser(u: User) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    avatarUrl: u.avatarUrl,
    role: u.role,
    status: u.status,
    emailVerified: u.emailVerified,
    storageQuota: u.storageQuota.toString(),
    // 已用空间 = 本地文件占用（配额口径：R2 中的文件不占配额，见 storage-stats.ts）
    storageUsed: (await localUsageOf(u.id)).toString(),
    createdAt: u.createdAt,
  };
}
