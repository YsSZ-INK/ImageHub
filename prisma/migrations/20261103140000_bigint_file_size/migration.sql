-- 文件字节数由 INT 改为 BIGINT：
-- 视频上传不设单文件大小上限（只受存储配额约束），超过 2GB 时 PG 的 int4 会溢出报错；
-- 分片上传会话的声明大小同理。SQLite 的 INTEGER 本身就是 64 位，开发库无需迁移。
ALTER TABLE "Image" ALTER COLUMN "size" TYPE BIGINT;
ALTER TABLE "UploadSession" ALTER COLUMN "size" TYPE BIGINT;
