import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { isSuper } from "@/lib/roles";
import { getAlbumForView, listImages } from "@/server/image.service";
import { AlbumDetailClient } from "@/components/album-detail-client";
import { GalleryView } from "@/components/gallery-view";
import { EmptyState } from "@/components/image-grid";

// 相册页：登录用户可见；拥有者可管理（移出/封面/删除/编辑），他人只读；外壳由 (console) 布局提供
export default async function AlbumPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireUser();
  const { id } = await params;

  try {
    const album = await getAlbumForView(id, viewer);
    const { items, nextCursor, total } = await listImages({
      viewer,
      scope: "album",
      albumId: album.id,
    });
    const isOwner = album.userId === viewer.id || isSuper(viewer.role);

    return isOwner ? (
      <AlbumDetailClient
        album={{
          id: album.id,
          name: album.name,
          description: album.description,
          visibility: album.visibility,
          coverImageId: album.coverImageId,
          imageCount: album.imageCount,
          // 管理员查看他人相册时显示归属用户
          ...(album.userId !== viewer.id ? { ownerName: album.user.name } : {}),
        }}
        showUploader={album.userId !== viewer.id}
        initialItems={items}
        initialCursor={nextCursor}
        initialTotal={total}
      />
    ) : (
      <>
        <div>
          <h1 className="text-xl font-bold">{album.name}</h1>
          {album.description && <p className="mt-1 text-sm text-muted-foreground">{album.description}</p>}
        </div>
        {items.length === 0 ? (
          <EmptyState title="相册里还没有图片" />
        ) : (
          <GalleryView initialItems={items} initialCursor={nextCursor} initialTotal={total} query={{ scope: "album", albumId: album.id }} />
        )}
      </>
    );
  } catch {
    notFound();
  }
}
