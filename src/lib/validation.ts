import { z } from "zod";

// 密码强度：至少 8 位，含大小写字母与数字
const strongPassword = z
  .string()
  .min(8, "密码至少 8 位")
  .max(72, "密码最长 72 位")
  .regex(/[a-z]/, "密码需包含小写字母")
  .regex(/[A-Z]/, "密码需包含大写字母")
  .regex(/[0-9]/, "密码需包含数字");

export const registerSchema = z.object({
  email: z.string().email("邮箱格式不正确").max(100),
  name: z
    .string()
    .min(2, "用户名至少 2 个字符")
    .max(20, "用户名最长 20 个字符")
    .regex(/^[a-zA-Z0-9_\-\u4e00-\u9fa5]+$/, "用户名仅限中英文、数字、下划线和连字符"),
  password: strongPassword,
  // 首注册门控令牌：部署方设置 SETUP_TOKEN 后，空库首次注册必须携带；其余注册不传即可
  setupToken: z.string().max(200).optional(),
});

export const profileSchema = z.object({
  name: registerSchema.shape.name.optional(),
  // 头像直接作为 <img src> 使用，仅允许 http(s) 外链
  // （挡住 data:、javascript: 等任意协议注入；空串表示清除头像）
  avatarUrl: z
    .string()
    .max(300)
    .refine((v) => v === "" || /^https?:\/\//i.test(v), "头像地址须为 http(s) 链接")
    .optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "请输入当前密码"),
  newPassword: strongPassword,
});

export const visibilityValues = ["PUBLIC", "UNLISTED", "PRIVATE"] as const;

export const imageUpdateSchema = z.object({
  filename: z.string().trim().min(1, "文件名不能为空").max(200, "文件名最长 200 个字符").optional(),
  visibility: z.enum(visibilityValues).optional(),
  albumId: z.string().nullable().optional(),
});

export const batchActionSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, "请先选择图片").max(2000),
  action: z.enum(["delete", "restore", "purge", "visibility", "album"]),
  visibility: z.enum(visibilityValues).optional(),
  albumId: z.string().nullable().optional(),
});

export const albumCreateSchema = z.object({
  name: z.string().min(1, "相册名不能为空").max(50),
  description: z.string().max(500).optional(),
  visibility: z.enum(visibilityValues).default("PUBLIC"),
});

export const albumUpdateSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  description: z.string().max(500).nullable().optional(),
  visibility: z.enum(visibilityValues).optional(),
  coverImageId: z.string().nullable().optional(),
});

// 图文动态：文字（可纯文字）+ 最多 9 张图（朋友圈式九宫格）
export const postCreateSchema = z.object({
  caption: z.string().max(1000, "文字最长 1000 字").default(""),
  imageIds: z.array(z.string().min(1)).max(9, "最多 9 张图片").default([]),
});

export const adminUserUpdateSchema = z.object({
  status: z.enum(["ACTIVE", "BANNED"]).optional(),
  // 仅超级管理员可调用本接口，故可授予/撤销 SUPERADMIN（服务端保证站点至少保留一个）
  role: z.enum(["USER", "ADMIN", "SUPERADMIN"]).optional(),
  storageQuotaGB: z.number().min(0.1).max(1024 * 10).optional(),
  // 管理员重置用户密码（复用注册密码强度校验）
  password: strongPassword.optional(),
});

// 管理员创建用户：复用注册的邮箱/用户名/密码强度校验
export const adminUserCreateSchema = registerSchema.extend({
  role: z.enum(["USER", "ADMIN", "SUPERADMIN"]).default("USER"),
  storageQuotaGB: z.number().min(0.1).max(1024 * 10).optional(),
});

export const adminSettingsSchema = z.object({
  siteName: z.string().min(1).max(50),
  allowRegister: z.boolean(),
  maxUploadMB: z.number().min(1).max(512),
  // 站点默认皮肤：未单独选择过主题的访客使用
  defaultSkin: z.enum(["ink", "ink2", "glass"]).default("ink"),
  // 存储驱动：local 本地磁盘 | r2 Cloudflare R2（写入桶由 r2UploadSlot 指定）
  storageDriver: z.enum(["local", "r2"]),
  r2Slots: z
    .array(
      z.object({
        // 槽位类型：决定必填项（R2 要 Account ID / OSS·COS 要 Region / S3 兼容要端点）。
        // 这些字段必须显式声明，否则 zod 会静默丢弃，保存后槽位降级成「R2 未配置」
        type: z.enum(["r2", "oss", "cos", "s3"]).optional(),
        accountId: z.string().max(128).trim(),
        accessKeyId: z.string().max(128).trim(),
        secretAccessKey: z.string().max(256),
        bucket: z.string().max(128).trim(),
        endpoint: z.string().max(255).trim().optional(),
        region: z.string().max(64).trim().optional(),
        label: z.string().max(40).trim().optional(),
        // 客户端只读标记：该槽位服务端已存有密钥（用于「留空沿用」的判定）
        hasSecret: z.boolean().optional(),
      })
    )
    .max(8),
  r2UploadSlot: z.number().int().min(0).max(7),
  // 图文动态图片的独立存放位置：inherit 跟随 storageDriver / local 本地 / r2 写入 postUploadSlot
  postStorageDriver: z.enum(["inherit", "local", "r2"]),
  postUploadSlot: z.number().int().min(0).max(7),
  // 邮件（SMTP）配置：host 为空表示未配置；端口 0 表示未设置
  smtpHost: z.string().max(255).trim(),
  smtpPort: z.number().int().min(0).max(65535),
  smtpSecure: z.boolean(),
  smtpUser: z.string().max(255).trim(),
  smtpPass: z.string().max(255),
  smtpFrom: z.string().max(255).trim(),
  // Redis 连接地址（可选）：留空回退环境变量 REDIS_URL，再无则限流降级进程内存
  redisUrl: z.string().max(255).trim(),
  // Redis 启用开关：false 时不连 Redis（限流走进程内存）
  redisEnabled: z.boolean(),
  // 对象存储公开访问域名（可选）：留空/不传保持原值
  r2PublicBase: z.string().max(255).trim().optional(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10),
  password: strongPassword,
});

export const requestResetSchema = z.object({
  email: z.string().email(),
});
