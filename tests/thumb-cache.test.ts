import { describe, expect, it } from "vitest";
import { thumbKey, THUMB_FORMATS, THUMB_WIDTHS } from "@/lib/thumb-cache";

describe("缩略图缓存键", () => {
  it("由存储标记 + 对象键 + 宽度 + 格式 + 缓存世代号组成，便于三处（路由/预热/失效）共用", () => {
    expect(thumbKey("r2:0", "images/u1/2026-01/a.jpg", 400, "webp")).toBe(
      "r2:0:images/u1/2026-01/a.jpg:w400:webp:o1"
    );
  });

  it("同一对象的不同宽度/格式互不冲突", () => {
    const keys = new Set<string>();
    for (const w of THUMB_WIDTHS) {
      for (const f of THUMB_FORMATS) keys.add(thumbKey("local", "k.jpg", w, f));
    }
    expect(keys.size).toBe(THUMB_WIDTHS.length * THUMB_FORMATS.length);
  });

  it("存储标记不同则键不同（迁移后不会串用另一份存储的缓存）", () => {
    expect(thumbKey("local", "k.jpg", 400, "webp")).not.toBe(thumbKey("r2:0", "k.jpg", 400, "webp"));
  });
});
