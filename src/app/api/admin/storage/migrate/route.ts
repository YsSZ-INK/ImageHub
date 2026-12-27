import { handle, assertSameOrigin, ok } from "@/lib/api";
import { requireApiSuper } from "@/lib/session";
import { startMigration, migrationStatus } from "@/server/migration.service";
import { z } from "zod";

export const runtime = "nodejs";
export const maxDuration = 60;

const schema = z
  .object({
    from: z.string().regex(/^(local|r2:\d+)$/, "无效的存储位置"),
    to: z.string().regex(/^(local|r2:\d+)$/, "无效的存储位置"),
    ids: z.array(z.string()).optional(),
    // 迁移节奏：每张之间的间隔，默认慢速（2 核小机器上更稳）
    pace: z.enum(["fast", "slow", "gentle"]).optional(),
  })
  .refine((v) => v.from !== v.to, { message: "源位置与目标位置相同" });

// 发起存量迁移（后台执行，立即返回）；指定 ids 时仅迁移勾选的图片
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  await requireApiSuper();
  const { from, to, ids, pace } = schema.parse(await req.json());
  await startMigration(from, to, ids, pace ?? "slow");
  return ok({ message: "迁移已开始" });
});

// 查询迁移进度（前端 2s 轮询）
export const GET = handle(async () => {
  await requireApiSuper();
  return ok(migrationStatus());
});
