import { handle, assertSameOrigin, ok, AppError } from "@/lib/api";
import { requireApiSuper } from "@/lib/session";
import { adminSettingsSchema } from "@/lib/validation";
import { getSettings, saveSettings, sanitizeSettings } from "@/lib/settings";
import { slotBaseName, slotConfigured, slotEndpoint } from "@/lib/markers";
import { logActivity } from "@/server/audit.service";

export const runtime = "nodejs";

// 返回前脱敏：R2 Secret / SMTP 授权码永不下发浏览器（置空 + has* 标记）
export const GET = handle(async () => {
  await requireApiSuper();
  return ok(sanitizeSettings(await getSettings()));
});

export const PUT = handle(async (req: Request) => {
  assertSameOrigin(req);
  const viewer = await requireApiSuper();
  const input = adminSettingsSchema.parse(await req.json());
  // 密钥只写不读：提交留空表示保持原值
  const current = await getSettings();
  if (input.smtpPass === "") input.smtpPass = current.smtpPass;
  // Redis 地址留空表示保持已存值不变（加密落库、不下发浏览器）
  if (input.redisUrl === "") input.redisUrl = current.redisUrl;
  // 公开域名：不传保持原值；非空必须是带主机名的 http(s) 地址，落库前去掉末尾斜杠
  if (input.r2PublicBase === undefined) {
    input.r2PublicBase = current.r2PublicBase;
  } else if (input.r2PublicBase) {
    if (!/^https?:\/\/[^/\s]+/i.test(input.r2PublicBase)) {
      throw new AppError("公开访问域名需以 http:// 或 https:// 开头，且包含主机名", 400);
    }
    input.r2PublicBase = input.r2PublicBase.replace(/\/+$/, "");
  }
  input.r2Slots = input.r2Slots.map((slot, i) => {
    if (slot.secretAccessKey) return slot;
    // 留空 = 沿用已存密钥。两步匹配：
    // 1) 按「除密钥外的身份字段」匹配（只改显示名或调整顺序时能对上）；
    // 2) 再按槽位下标回退——界面显示「已保存（留空保持不变）」，说明密钥还在服务端，
    //    用户改了桶名/Access Key 时也必须能保存成功，否则会出现「测试连接通过、保存却报配置不完整」
    const byIdentity = current.r2Slots.find(
      (p) =>
        (p.type ?? "r2") === (slot.type ?? "r2") &&
        p.accountId === slot.accountId &&
        p.accessKeyId === slot.accessKeyId &&
        p.bucket === slot.bucket &&
        (p.endpoint ?? "") === (slot.endpoint ?? "") &&
        (p.region ?? "") === (slot.region ?? "")
    );
    const byIndex = slot.hasSecret ? current.r2Slots[i] : undefined;
    return { ...slot, secretAccessKey: (byIdentity ?? byIndex)?.secretAccessKey ?? "" };
  });
  // 合并后不允许出现「填了一半」的槽位。必填项按槽位类型判定（R2 要 Account ID、
  // OSS/COS 要 Region、S3 兼容要端点），且报错要指出到底缺哪几项，避免只给一句「配置不完整」
  for (let i = 0; i < input.r2Slots.length; i++) {
    const s = input.r2Slots[i];
    const touched = s.accountId || s.accessKeyId || s.bucket || s.endpoint || s.region;
    if (!touched) continue;
    if (slotConfigured(s) && s.secretAccessKey) continue;
    const type = s.type ?? "r2";
    const missing: string[] = [];
    if (type === "r2" && !s.accountId) missing.push("Account ID");
    if ((type === "oss" || type === "cos") && !s.region) missing.push("Region");
    if (type === "s3" && !slotEndpoint(s)) missing.push("S3 端点");
    if (!s.accessKeyId) missing.push("Access Key ID");
    if (!s.secretAccessKey) missing.push("Access Key Secret");
    if (!s.bucket) missing.push("Bucket");
    throw new AppError(`${slotBaseName(type)} 桶 ${i + 1} 缺少：${missing.join(" / ")}`, 400);
  }
  await saveSettings(input);
  await logActivity(viewer.id, "settings", "更新了站点设置");
  return ok({ message: "设置已保存" });
});
