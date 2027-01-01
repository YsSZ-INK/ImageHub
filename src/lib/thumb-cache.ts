// 缩略图两级缓存：内存 LRU → 磁盘持久缓存（storage/.thumbs/）→ 回源对象存储
// - 内存命中：微秒级；磁盘命中：毫秒级（免一次 R2/OSS 跨网回源，国内访问 R2 尤其明显）
// - 磁盘缓存持久存在（服务重启不丢，冷启动也快）；仅受磁盘容量约束，可在运维时整目录清理
// - 并发去重：画廊一次挂载几十张缩略图，同 key 回源只发生一次
import { promises as fs } from "fs";
import path from "path";
import os from "os";
import { createHash } from "crypto";
import sharp from "sharp";
import { storageRoot } from "@/lib/storage/local";

// sharp 线程池自适应：1-2 核机器限单线程，避免大图缩放把 CPU 打满（SSH/反代被饿死）
sharp.concurrency(Math.min(2, Math.max(1, os.cpus().length - 1)));

const MAX_BYTES = 128 * 1024 * 1024;

const map = new Map<string, Buffer>();
const inflight = new Map<string, Promise<Buffer>>();
let totalBytes = 0;

function touch(key: string, buf: Buffer) {
  map.delete(key);
  map.set(key, buf);
}

function store(key: string, buf: Buffer) {
  // 记账：同 key 被覆盖时必须先扣掉旧值，否则 totalBytes 只增不减，
  // 会让 LRU 提前触发淘汰（看起来「缓存莫名其妙变小」）
  const prev = map.get(key);
  if (prev) totalBytes -= prev.length;
  totalBytes += buf.length;
  touch(key, buf);
  // 超上限时从最旧开始淘汰（Map 迭代序即插入序）
  while (totalBytes > MAX_BYTES && map.size > 1) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    totalBytes -= map.get(oldest)!.length;
    map.delete(oldest);
  }
}

// 磁盘缓存路径：key 哈希为文件名（key 含存储标记与对象键，无路径注入风险）。
// 扩展名跟内容真实格式走（key 结尾 :avif / :webp），避免出现「.webp 文件里装 AVIF 字节」
function diskPath(key: string) {
  const hash = createHash("sha1").update(key).digest("hex");
  const ext = key.endsWith(":avif") ? "avif" : "webp";
  return path.join(storageRoot(), ".thumbs", `${hash}.${ext}`);
}

async function readDisk(key: string): Promise<Buffer | null> {
  try {
    const buf = await fs.readFile(diskPath(key));
    if (buf.length > 0) return buf;
    return null;
  } catch {
    return null;
  }
}

async function writeDisk(key: string, buf: Buffer) {
  try {
    const p = diskPath(key);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, buf);
  } catch {
    // 磁盘写失败不影响服务（下次仍走回源）
  }
}

// 生成限流：画廊/列表一次挂载几十张缩略图，同时跑 sharp 会把小核 CPU 打满（SSH、反代都会被饿死）。
// 全局同时生成张数限制为 CPU-1；排队请求共享同一个 inflight 任务，不会重复生成
const MAX_GENERATE = Math.min(2, Math.max(1, os.cpus().length - 1));
let generating = 0;
const waiting: (() => void)[] = [];

async function acquireSlot() {
  if (generating < MAX_GENERATE) {
    generating++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
  // 名额由 releaseSlot 直接转交，这里不再加 generating
}

function releaseSlot() {
  const next = waiting.shift();
  if (next) next();
  else generating--;
}

export function getThumb(key: string, loader: () => Promise<Buffer>): Promise<Buffer> {
  const hit = map.get(key);
  if (hit) {
    touch(key, hit);
    return Promise.resolve(hit);
  }
  const running = inflight.get(key);
  if (running) return running;
  const task = (async () => {
    // 先查磁盘持久缓存：命中则回填内存，免跨网回源
    const disk = await readDisk(key);
    if (disk) {
      store(key, disk);
      return disk;
    }
    // 生成前排队，避免并发把 CPU 打满
    await acquireSlot();
    try {
      // 排队期间同 key 可能已被生成（内存里已经有了）
      const cached = map.get(key);
      if (cached) {
        touch(key, cached);
        return cached;
      }
      const buf = await loader();
      store(key, buf);
      void writeDisk(key, buf);
      return buf;
    } finally {
      releaseSlot();
    }
  })().finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, task);
  return task;
}

// 缩略图缓存键：存储标记 + 对象键 + 目标宽度 + 输出格式。
// 统一在这里拼，避免路由、上传预热、旋转失效三处字符串漂移导致缓存不命中/失效不到
export type ThumbFormat = "avif" | "webp";
export const THUMB_WIDTHS = [400, 800, 1600, 2560] as const;
export const THUMB_FORMATS: ThumbFormat[] = ["avif", "webp"];

export function thumbKey(storage: string, storageKey: string, width: number, fmt: ThumbFormat) {
  // 末尾的 o1 是「缩略图已按 EXIF 方向摆正」的缓存世代号：
  // 老缓存里存的是未旋转的缩略图，加上世代号后这些旧条目自然失效，无需手工清缓存
  return `${storage}:${storageKey}:w${width}:${fmt}:o1`;
}

// 上传时已生成好缩略图：直接进两级缓存，首次访问零生成
export function prewriteThumb(key: string, buf: Buffer) {
  store(key, buf);
  void writeDisk(key, buf);
}

// 图片原位重写（旋转）后失效指定 key 的缩略图缓存（内存 + 磁盘），下次访问按新原图重建
export function invalidateThumb(key: string) {
  // 同步扣减记账，否则失效后的字节数仍算在头上，LRU 会越来越早淘汰
  const prev = map.get(key);
  if (prev) {
    totalBytes -= prev.length;
    map.delete(key);
  }
  void fs.rm(diskPath(key), { force: true }).catch(() => {});
}

// 一天一清：本地缩略图缓存每天整目录清空一次，之后访问自动从原图重建
const CLEAN_MS = 24 * 60 * 60 * 1000;
async function cleanAll() {
  map.clear();
  inflight.clear();
  totalBytes = 0;
  try {
    await fs.rm(path.join(storageRoot(), ".thumbs"), { recursive: true, force: true });
  } catch {
    // 清理失败不影响服务
  }
}
void setInterval(() => void cleanAll(), CLEAN_MS).unref();
