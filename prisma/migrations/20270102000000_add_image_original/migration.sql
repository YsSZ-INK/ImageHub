-- 上传时另存一份未重编码的原件，供「查看原图 / 下载」使用
ALTER TABLE "Image" ADD COLUMN "originalKey" TEXT;
ALTER TABLE "Image" ADD COLUMN "originalMime" TEXT;
