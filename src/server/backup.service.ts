import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { createReadStream } from "fs";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { c as tarCreate, x as tarExtract } from "tar";
import { prisma } from "@/lib/db";
import { storageRoot } from "@/lib/storage/local";
import { nodeReadableToWeb } from "@/lib/storage/web-stream";
import { AppError } from "@/lib/api";

/**
 * 站点备份 / 还原
 * 备份文件：单个 .tar.gz（gzip 最高压缩），包含
 *   backup.json  —— 元信息（应用标识 / 版本 / 时间 / 数量统计）
 *   db.json      —— 全部数据库表数据（JSON，BigInt 字段转字符串）
 *   files/**     —— 存储目录全部文件（图片原图、缩略图、视频）
 * 还原：上传同一备份文件，清空并重建数据库数据、替换存储文件。
 */

const BACKUP_MAGIC = { app: "imagehub", version: 1 } as const;

// 还原上限：备份上传是超级管理员专属入口，但仍要防「超大压缩包 / 解压炸弹 / 海量小文件」把磁盘打满。
// 两项都在写入前（filter 阶段）判定，超限即中止，数据库与现有存储文件保持原样
const MAX_ARCHIVE_BYTES = 8 * 1024 ** 3; // 压缩包本身 8GB
const MAX_EXTRACTED_BYTES = 64 * 1024 ** 3; // 解压后 64GB
const MAX_ENTRIES = 200_000; // 条目数（海量小文件会耗尽 inode）

// JSON 序列化：BigInt → 字符串（User.storageQuota / storageUsed）
function jsonSafe(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
}

type DbDump = {
  settings: unknown[];
  users: unknown[];
  albums: unknown[];
  posts: unknown[];
  images: unknown[];
  apiTokens: unknown[];
  tokens: unknown[];
  accounts: unknown[];
  sessions: unknown[];
};

// 导出全部表数据（cuid 主键，无自增序列，直接整表导出即可）
async function dumpDatabase(): Promise<{ rows: DbDump; counts: Record<string, number> }> {
  const [settings, users, albums, posts, images, apiTokens, tokens, accounts, sessions] =
    await Promise.all([
      prisma.setting.findMany(),
      prisma.user.findMany(),
      prisma.album.findMany(),
      prisma.post.findMany(),
      prisma.image.findMany(),
      prisma.apiToken.findMany(),
      prisma.token.findMany(),
      prisma.account.findMany(),
      prisma.session.findMany(),
    ]);
  const rows: DbDump = { settings, users, albums, posts, images, apiTokens, tokens, accounts, sessions };
  const counts = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length]));
  return { rows, counts };
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

// 生成备份压缩包，返回文件路径与清理函数（下载完成后务必调用 cleanup）
export async function createBackupFile(): Promise<{
  file: string;
  counts: Record<string, number>;
  cleanup: () => Promise<void>;
}> {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), "ihbackup-"));
  const file = path.join(os.tmpdir(), `imagehub-backup-${stamp()}.tar.gz`);
  try {
    const { rows, counts } = await dumpDatabase();
    await fs.writeFile(path.join(staging, "db.json"), jsonSafe(rows), "utf8");
    await fs.writeFile(
      path.join(staging, "backup.json"),
      JSON.stringify({ ...BACKUP_MAGIC, createdAt: new Date().toISOString(), counts }),
      "utf8"
    );
    // 存储目录 → files/**（目录不存在时跳过）
    // 跳过 .chunks（未完成的分片暂存）、.rawcache/.thumbs（可重建的派生缓存）：
    // 这些既不是用户数据，又会把备份体积撑大数倍；还原后按需重建
    const root = storageRoot();
    const SKIP_DIRS = new Set([".chunks", ".rawcache", ".thumbs"]);
    if (await pathExists(root)) {
      await fs.cp(root, path.join(staging, "files"), {
        recursive: true,
        filter: (src) => !SKIP_DIRS.has(path.basename(src)),
      });
    } else {
      await fs.mkdir(path.join(staging, "files"), { recursive: true });
    }
    // 打包：gzip 最高压缩，portable 保证跨平台路径
    await tarCreate(
      { gzip: { level: 9 }, file, cwd: staging, portable: true },
      ["backup.json", "db.json", "files"]
    );
    return { file, counts, cleanup: () => cleanupAll(staging, file) };
  } catch (err) {
    await cleanupAll(staging, file);
    throw err;
  }
}

async function cleanupAll(staging: string, file: string): Promise<void> {
  await Promise.all([
    fs.rm(staging, { recursive: true, force: true }),
    fs.rm(file, { force: true }),
  ]);
}

// 还原：从上传流解包 → 校验 → 事务重建数据库 → 替换存储文件
export async function restoreBackup(body: ReadableStream): Promise<{
  counts: Record<string, number>;
  files: number;
}> {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), "ihrestore-"));
  try {
    // 流式解包（tar.x 自动识别 gzip）：入流量与解压规模都要设上限
    let received = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        received += chunk.length;
        if (received > MAX_ARCHIVE_BYTES) {
          cb(new AppError(`备份文件超过上限 ${Math.round(MAX_ARCHIVE_BYTES / 1024 ** 3)}GB`, 413));
          return;
        }
        cb(null, chunk);
      },
    });
    // filter 在条目数据写入磁盘之前调用：超限的条目直接不落盘，并在解包结束后统一报错
    let entries = 0;
    let declared = 0;
    let overLimit: string | null = null;
    const unpack = tarExtract({
      cwd: staging,
      filter: (_p, entry) => {
        entries += 1;
        declared += entry.size ?? 0;
        if (entries > MAX_ENTRIES) overLimit = `备份条目数超过上限（${MAX_ENTRIES}）`;
        else if (declared > MAX_EXTRACTED_BYTES) overLimit = "备份解压后体积超过上限";
        return overLimit === null;
      },
    });
    try {
      await pipeline(Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]), meter, unpack);
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError("备份文件解压失败（文件损坏或不是 .tar.gz）", 400);
    }
    if (overLimit) throw new AppError(`${overLimit}，已中止还原（现有数据未变动）`, 413);

    // 校验备份文件
    const metaPath = path.join(staging, "backup.json");
    const dbPath = path.join(staging, "db.json");
    if (!(await pathExists(metaPath)) || !(await pathExists(dbPath))) {
      throw new AppError("无效的备份文件（缺少 backup.json / db.json）", 400);
    }
    const meta = JSON.parse(await fs.readFile(metaPath, "utf8")) as { app?: string; version?: number };
    if (meta.app !== BACKUP_MAGIC.app || meta.version !== BACKUP_MAGIC.version) {
      throw new AppError("不是 ImageHub 的备份文件，或版本不兼容", 400);
    }
    const rows = JSON.parse(await fs.readFile(dbPath, "utf8")) as DbDump;
    for (const key of Object.keys(rows) as (keyof DbDump)[]) {
      if (!Array.isArray(rows[key])) throw new AppError("备份数据不完整", 400);
    }

    // 事务重建数据库（大数据量放宽超时；按依赖顺序清空与重建）
    await prisma.$transaction(
      async (tx) => {
        await tx.account.deleteMany();
        await tx.session.deleteMany();
        await tx.apiToken.deleteMany();
        await tx.token.deleteMany();
        await tx.image.deleteMany();
        await tx.post.deleteMany();
        await tx.album.deleteMany();
        await tx.user.deleteMany();
        await tx.setting.deleteMany();

        // BigInt 字段还原（JSON 中为字符串）
        const users = (rows.users as Record<string, unknown>[]).map((u) => ({
          ...u,
          storageQuota: BigInt(String(u.storageQuota ?? "0")),
          storageUsed: BigInt(String(u.storageUsed ?? "0")),
        }));
        const images = (rows.images as Record<string, unknown>[]).map((i) => ({
          ...i,
          size: BigInt(String(i.size ?? "0")),
        }));
        await tx.user.createMany({ data: users as never });
        await tx.album.createMany({ data: rows.albums as never });
        await tx.post.createMany({ data: rows.posts as never });
        await tx.image.createMany({ data: images as never });
        await tx.apiToken.createMany({ data: rows.apiTokens as never });
        await tx.token.createMany({ data: rows.tokens as never });
        await tx.setting.createMany({ data: rows.settings as never });
        await tx.account.createMany({ data: rows.accounts as never });
        await tx.session.createMany({ data: rows.sessions as never });
      },
      { timeout: 120_000, maxWait: 10_000 }
    );

    // 替换存储文件：旧内容先整体挪到存储卷内的临时目录，写入新内容成功后再删；
    // 中途失败则把旧内容搬回原处，避免出现「数据库已还原、文件却半新半旧」。
    // 临时目录只能放在 storageRoot 之内：生产环境 storage 是挂载卷，跨文件系统 rename 会 EXDEV
    const root = storageRoot();
    await fs.mkdir(root, { recursive: true });
    const retired = path.join(root, `.restore-old-${Date.now()}`);
    const src = path.join(staging, "files");
    let files = 0;
    await fs.mkdir(retired, { recursive: true });
    const moved: string[] = [];
    try {
      // 先数好备份内的文件数（不能数 root：临时目录也在 root 内）
      if (await pathExists(src)) files = (await countFiles(src)).total;
      for (const entry of await fs.readdir(root)) {
        if (entry === path.basename(retired)) continue;
        await fs.rename(path.join(root, entry), path.join(retired, entry));
        moved.push(entry);
      }
      if (await pathExists(src)) await fs.cp(src, root, { recursive: true });
      await fs.rm(retired, { recursive: true, force: true });
    } catch (e) {
      // 回滚：清掉写了一半的新内容，再把旧内容搬回原位
      for (const entry of await fs.readdir(root)) {
        if (entry === path.basename(retired)) continue;
        await fs.rm(path.join(root, entry), { recursive: true, force: true }).catch(() => {});
      }
      for (const entry of moved) {
        await fs.rename(path.join(retired, entry), path.join(root, entry)).catch(() => {});
      }
      await fs.rm(retired, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    return { counts: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length])), files };
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

async function countFiles(dir: string): Promise<{ total: number }> {
  let total = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) total += (await countFiles(p)).total;
    else total += 1;
  }
  return { total };
}

// 下载流：读取备份文件并在结束后清理临时产物
export function backupDownloadStream(file: string, cleanup: () => Promise<void>): ReadableStream {
  const stream = createReadStream(file);
  void new Promise<void>((resolve) => stream.on("close", resolve)).then(() => cleanup());
  // 带保护的桥接：下载中途断开时不往已关闭的 controller 写（否则 ERR_INVALID_STATE 冒到进程层）
  return nodeReadableToWeb(stream);
}
