import type { NextAuthConfig } from "next-auth";

/**
 * 会话绝对有效期：登录满 24 小时必须重新登录。
 *
 * 为什么需要额外判断（不能只靠 session.maxAge）：
 * Auth.js 在每次读取会话（GET /api/auth/session、每次经过 middleware）时都会用
 * `exp = 当前时间 + maxAge` 重新签发 JWT，并把 Cookie 一起续期，于是 maxAge 变成「滑动过期」——
 * 3 天有效实际是「只要 3 天内来过就永远在线」。浏览器开启「恢复上次会话」时，
 * 会话 Cookie 也会被跨重启保留，看起来就是「几天没登录居然还在」。
 *
 * 因此登录时把登录时刻快照进令牌（token.lt），之后每次校验都对比这个固定起点，
 * 超过 24 小时直接返回 null 作废旧令牌（Auth.js 会顺手清掉 Cookie）。
 */
export const SESSION_ABSOLUTE_MS = 24 * 60 * 60 * 1000;

// 边缘安全配置：不含 Prisma，供 middleware 使用
export const authConfig = {
  pages: { signIn: "/" },
  trustHost: true,
  // maxAge 与绝对有效期保持一致：JWT 的 exp 也是 1 天，空闲超过一天直接解不开
  session: { strategy: "jwt", maxAge: SESSION_ABSOLUTE_MS / 1000 },
  providers: [], // 凭证 Provider 在 lib/auth.ts（Node 运行时）中注册
  callbacks: {
    // 登录成功后把 id / role 写入 JWT
    jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id;
        token.role = (user as { role?: string }).role ?? "USER";
        // 签发时快照 tokenVersion，改密后与库中值失配即视为旧会话（见 session.ts）
        token.tv = (user as { tokenVersion?: number }).tokenVersion ?? 0;
        // 登录时刻：绝对有效期的起点，后续每次重新签发都原样保留
        token.lt = Date.now();
      }
      if (trigger === "update" && session?.name) token.name = session.name;

      // 绝对过期：登录满 24 小时即作废。
      // 升级前签发的旧令牌没有 lt，从本次访问开始计时，避免部署后被集体踢下线
      if (typeof token.lt !== "number") token.lt = Date.now();
      if (Date.now() - (token.lt as number) > SESSION_ABSOLUTE_MS) return null;
      return token;
    },
    session({ session, token }) {
      if (token && session.user) {
        session.user.id = token.id as string;
        session.user.role = (token.role as string) ?? "USER";
        session.user.tokenVersion = typeof token.tv === "number" ? token.tv : undefined;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
