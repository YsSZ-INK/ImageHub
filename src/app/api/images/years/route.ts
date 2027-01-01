import { handle, ok } from "@/lib/api";
import { requireApiUser } from "@/lib/session";
import { listImageYears } from "@/server/image.service";

export const runtime = "nodejs";

// 「按年分类」下拉的年份列表：scope=mine 我的图片 / album 某个相册（带相册 id）
export const GET = handle(async (req: Request) => {
  const viewer = await requireApiUser();
  const url = new URL(req.url);
  const scope = url.searchParams.get("scope") === "album" ? "album" : "mine";
  const gallery = url.searchParams.get("gallery") ?? "";
  const years = await listImageYears({
    viewer,
    scope,
    albumId: url.searchParams.get("albumId") ?? undefined,
    storage: url.searchParams.get("storage") ?? undefined,
    gallery: gallery === "in" || gallery === "out" ? gallery : undefined,
  });
  return ok({ years });
});
