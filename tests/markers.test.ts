import { describe, expect, it } from "vitest";
import { slotBaseName, slotConfigured, slotDisplayName, slotEndpoint } from "@/lib/markers";

// 这些断言守护「新增 OSS/COS/S3 桶保存时报 R2 不完整」这类回归：
// 必填项必须按槽位类型判定，不能一律要求 Account ID
describe("存储槽位必填项（slotConfigured）", () => {
  it("S3 兼容只认自定义端点，不要求 Account ID", () => {
    expect(slotConfigured({ type: "s3", endpoint: "https://s3.bj.baidubce.com", accessKeyId: "ak", bucket: "b" })).toBe(true);
    expect(slotConfigured({ type: "s3", accessKeyId: "ak", bucket: "b" })).toBe(false);
  });

  it("OSS / COS 需要 Region（端点按 Region 推导）", () => {
    expect(slotConfigured({ type: "oss", region: "oss-cn-hangzhou", accessKeyId: "ak", bucket: "b" })).toBe(true);
    expect(slotConfigured({ type: "oss", accessKeyId: "ak", bucket: "b" })).toBe(false);
    expect(slotConfigured({ type: "cos", region: "ap-guangzhou", accessKeyId: "ak", bucket: "b" })).toBe(true);
  });

  it("R2 需要 Account ID", () => {
    expect(slotConfigured({ type: "r2", accountId: "abc123", accessKeyId: "ak", bucket: "b" })).toBe(true);
    // 早期未记录类型的槽位按 R2 处理
    expect(slotConfigured({ accountId: "", accessKeyId: "ak", bucket: "b" })).toBe(false);
  });

  it("缺少 Access Key / Bucket 时一律视为未配置", () => {
    expect(slotConfigured({ type: "s3", endpoint: "https://s3.example.com", bucket: "b" })).toBe(false);
    expect(slotConfigured({ type: "s3", endpoint: "https://s3.example.com", accessKeyId: "ak" })).toBe(false);
  });
});

describe("端点推导与显示名", () => {
  it("按类型推导端点", () => {
    expect(slotEndpoint({ type: "r2", accountId: "abc" })).toBe("https://abc.r2.cloudflarestorage.com");
    expect(slotEndpoint({ type: "oss", region: "oss-cn-hangzhou" })).toBe("https://oss-oss-cn-hangzhou.aliyuncs.com");
    expect(slotEndpoint({ type: "s3", endpoint: " http://minio.local:9000 " })).toBe("http://minio.local:9000");
    expect(slotEndpoint({ type: "s3" })).toBe("");
  });

  it("显示名：自定义优先，多槽带序号", () => {
    expect(slotDisplayName({ type: "s3" }, 0, 1)).toBe("S3");
    expect(slotDisplayName({ type: "r2" }, 1, 3)).toBe("R2-2");
    expect(slotDisplayName({ type: "oss", label: "备份桶" }, 0, 2)).toBe("备份桶-1");
    expect(slotBaseName(undefined)).toBe("R2");
  });
});
