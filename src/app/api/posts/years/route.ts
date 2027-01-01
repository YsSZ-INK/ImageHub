import { handle, ok } from "@/lib/api";
import { requireApiUser } from "@/lib/session";
import { listPostYears } from "@/server/post.service";

export const runtime = "nodejs";

// 图文动态「按年分类」下拉的年份列表
export const GET = handle(async () => {
  await requireApiUser();
  return ok({ years: await listPostYears() });
});
