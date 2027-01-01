import type { ImageDTO } from "@/server/image.service";
import { isInk2Now } from "@/lib/skin";

function thumbnailRect(id: string) {
  const card = document.querySelector<HTMLElement>(`[data-preview-id="${CSS.escape(id)}"]`);
  const image = card?.querySelector<HTMLElement>("img, video");
  const rect = image?.getBoundingClientRect();
  return rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight ? rect : null;
}

// Animate a temporary image so the preview controls remain stationary.
export function animatePreview(image: ImageDTO, area: HTMLElement | null, closing: boolean): Promise<void> {
  if (!isInk2Now()) return Promise.resolve();
  if (!area || image.kind === "video" || matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
  const thumb = thumbnailRect(image.id);
  const bounds = area.getBoundingClientRect();
  if (!thumb || !bounds.width || !bounds.height) return Promise.resolve();
  const ratio = image.width > 0 && image.height > 0 ? image.width / image.height : thumb.width / thumb.height;
  const width = Math.min(bounds.width, bounds.height * ratio);
  const height = width / ratio;
  const full = new DOMRect(bounds.x + (bounds.width - width) / 2, bounds.y + (bounds.height - height) / 2, width, height);
  const from = closing ? full : thumb;
  const to = closing ? thumb : full;
  const ghost = document.createElement("img");
  ghost.src = image.thumbUrl;
  ghost.alt = "";
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, {
    position: "fixed", zIndex: "1000", pointerEvents: "none", objectFit: "cover",
    left: `${from.x}px`, top: `${from.y}px`, width: `${from.width}px`, height: `${from.height}px`,
    borderRadius: closing ? "0px" : "12px",
  });
  document.body.appendChild(ghost);
  const animation = ghost.animate([
    { left: `${from.x}px`, top: `${from.y}px`, width: `${from.width}px`, height: `${from.height}px`, borderRadius: closing ? "0px" : "12px" },
    { left: `${to.x}px`, top: `${to.y}px`, width: `${to.width}px`, height: `${to.height}px`, borderRadius: closing ? "12px" : "0px" },
  ], { duration: 340, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" });
  return animation.finished.then(() => {}, () => {}).finally(() => ghost.remove());
}
