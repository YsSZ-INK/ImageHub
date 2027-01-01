import { requireUser } from "@/lib/session";
import { isAdminRole, isSuper } from "@/lib/roles";
import { listPostUploaders } from "@/server/image.service";
import { DailyAlbumClient } from "@/components/daily-album-client";

export const dynamic = "force-dynamic";

// 日常记录（虚拟相册）：静态段优先于 /albums/[id]，"daily" 不会落入动态路由。
// 所有登录用户都能进，可见范围按角色收窄——超级管理员看全员；管理员看全员（仅公开已过审）；
// 普通用户只看自己发布的动态照片
export default async function DailyAlbumPage() {
  const user = await requireUser();
  const isAdmin = isAdminRole(user.role);
  // 「用户」筛选项只给管理员：普通用户本来就只看得到自己的照片，没有筛选必要
  const uploaders = isAdmin ? await listPostUploaders() : [];
  return (
    <DailyAlbumClient
      uploaders={uploaders}
      me={{ id: user.id, name: user.name, isAdmin, isSuper: isSuper(user.role) }}
    />
  );
}
