import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { isAdminRole } from "@/lib/roles";
import { listPostUploaders } from "@/server/image.service";
import { DailyAlbumClient } from "@/components/daily-album-client";

export const dynamic = "force-dynamic";

// 日常记录（虚拟相册，仅管理员可见）：静态段优先于 /albums/[id]，"daily" 不会落入动态路由
export default async function DailyAlbumPage() {
  const user = await requireUser();
  if (!isAdminRole(user.role)) redirect("/albums");
  // 上传者筛选项只给管理员（本页本身也只对管理员开放）
  const uploaders = await listPostUploaders();
  return <DailyAlbumClient uploaders={uploaders} />;
}
