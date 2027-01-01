import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { parseThemeFile, parseThemePackage } from "@/lib/custom-theme";

// 手工拼一个最小 zip（不校验 CRC，解析器也不需要）：支持 stored 与 deflate 两种方式
function makeZip(entries: { name: string; content: string; deflate?: boolean }[]): Uint8Array {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const raw = Buffer.from(e.content, "utf8");
    const comp = e.deflate ? deflateRawSync(raw) : raw;
    const method = e.deflate ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    const localEntry = Buffer.concat([local, name, comp]);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cd, name]));
    chunks.push(localEntry);
    offset += localEntry.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, cdBuf, eocd]));
}

describe("自定义主题解析", () => {
  it("解析 JSON：name + light / dark，变量名统一补 --", () => {
    const t = parseThemeFile(
      JSON.stringify({
        name: "海盐",
        light: { primary: "200 80% 45%", "--ring": "200 80% 45%" },
        dark: { primary: "200 80% 70%" },
      }),
      "theme.json"
    );
    expect(t.name).toBe("海盐");
    expect(t.light).toEqual({ "--primary": "200 80% 45%", "--ring": "200 80% 45%" });
    expect(t.dark).toEqual({ "--primary": "200 80% 70%" });
  });

  it("解析扁平 JSON（无 light 包装）并用文件名兜底主题名", () => {
    const t = parseThemeFile(JSON.stringify({ primary: "0 0% 9%" }), "海盐.json");
    expect(t.name).toBe("海盐");
    expect(t.light).toEqual({ "--primary": "0 0% 9%" });
    expect(t.dark).toBeUndefined();
  });

  it("解析 CSS：:root 为亮色、.dark 为暗色", () => {
    const t = parseThemeFile(
      ":root { --primary: 214 76% 52%; --radius: 0.75rem; }\n.dark { --primary: 212 88% 64%; }",
      "ocean.css"
    );
    expect(t.name).toBe("ocean");
    expect(t.light).toEqual({ "--primary": "214 76% 52%", "--radius": "0.75rem" });
    expect(t.dark).toEqual({ "--primary": "212 88% 64%" });
  });

  it("拒绝危险值（能跳出 CSS 声明的字符）与空文件、坏 JSON", () => {
    expect(() => parseThemeFile("", "a.json")).toThrow("空的");
    expect(() => parseThemeFile("{bad", "a.json")).toThrow("合法的 JSON");
    expect(() => parseThemeFile("{}", "a.json")).toThrow("没有可用的颜色变量");
    const t = parseThemeFile(
      JSON.stringify({ name: "x", light: { primary: "0 0% 9%} body{display:none", ok: "1 2% 3%" } }),
      "x.json"
    );
    expect(t.light).toEqual({ "--ok": "1 2% 3%" });
  });
});

describe("自定义主题压缩包（zip）", () => {
  it("解压 zip 内的 theme.json（deflate 压缩）", async () => {
    const zip = makeZip([
      {
        name: "theme.json",
        deflate: true,
        content: JSON.stringify({ name: "海盐", light: { primary: "200 80% 45%" }, dark: { primary: "200 80% 70%" } }),
      },
      { name: "README.txt", content: "说明文件应被忽略" },
    ]);
    const t = await parseThemePackage(zip, "海盐主题包.zip");
    expect(t.name).toBe("海盐");
    expect(t.light).toEqual({ "--primary": "200 80% 45%" });
    expect(t.dark).toEqual({ "--primary": "200 80% 70%" });
  });

  it("zip 内的 CSS 主题（stored 未压缩），主题名取压缩包名", async () => {
    const zip = makeZip([
      { name: "__MACOSX/._theme.css", content: "垃圾" },
      { name: "theme.css", content: ":root{--primary: 214 76% 52%}\n.dark{--primary: 212 88% 64%}" },
    ]);
    const t = await parseThemePackage(zip, "海风.zip");
    expect(t.name).toBe("海风");
    expect(t.light).toEqual({ "--primary": "214 76% 52%" });
    expect(t.dark).toEqual({ "--primary": "212 88% 64%" });
  });

  it("压缩包里没有主题文件时报错；非 zip 的 JSON 也能走同一入口", async () => {
    const zip = makeZip([{ name: "readme.txt", content: "no theme" }]);
    await expect(parseThemePackage(zip, "x.zip")).rejects.toThrow("没有找到主题文件");
    const t = await parseThemePackage(new TextEncoder().encode(JSON.stringify({ name: "纯文本", primary: "0 0% 9%" })), "t.json");
    expect(t.name).toBe("纯文本");
  });
});
