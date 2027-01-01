# ImageHub —— 自托管私有图床 + 画廊

基于 Next.js 15 + React 19 + TypeScript + Prisma 6 + Auth.js v5 + Tailwind CSS 4 的单实例自托管图床，图片与视频共用一套上传、权限与浏览链路。数据都在你自己机器上：内置「水墨 / 水墨新版 / 液态玻璃」三套皮肤，支持设置站点默认主题与导入自定义主题。

![Build](https://github.com/YsSZ-INK/ImageHub/actions/workflows/docker.yml/badge.svg)
![License](https://img.shields.io/badge/license-GPL--3.0-blue)

## 特性

**上传与处理**
- 图片（jpg / png / webp / gif / avif）与视频（mp4 / webm / mov / mkv）统一管理，视频不限大小
- 拖拽 / 粘贴 / URL 抓取；超过 16MB 自动分片（5MB/片）断点续传；同用户 sha256 秒传去重
- 魔数校验与 EXIF 剥离；可选自动转 WebP；缩略图四档（400/800/1600/2560）自动协商 AVIF / WebP，按 EXIF 方向摆正
- 上传即另存原件：「查看原图」「下载」取的都是上传时的原始字节，老数据自动回落主文件
- 视频以首帧作封面，灯箱内直接播放，拖动进度走 Range 206

**浏览与整理**
- 瀑布流 / 等比方格；水墨新版与液态玻璃共用六列网格（小屏 4 列、手机 2 列），每日相册同样跟随六列
- 图片卡片信息条常驻文件名，点铅笔即可在信息条内原位重命名：自动选中主文件名，Enter 或失焦保存、Esc 取消，只修改数据库里的展示文件名，不动存储里的文件本体
- 灯箱渐进加载（预览档 → 原图），`←` `→` 翻页、`Esc` 关闭，手机返回键先关灯箱；灯箱内「查看原图」按窗口适配显示真原件，可切回压缩版；页码按全部照片计数，翻到页尾自动加载下一页
- 旋转默认只本地生效（纯 CSS）；确认方向后点「应用到服务器」，才由服务端重编码原图、交换宽高、bump 版本并失效缓存
- 公共画廊大屏模式：整屏轮播（5 秒一张，`←` `→` / 空格 / `Esc`），同样支持本地旋转
- 「我的图片」与公共画廊按年筛选；全站统一翻页条「上一页 · 第 x / N 页 · 下一页 · 共 N 张」
- 相册分组与封面；按存储位置、画廊状态、相册归属筛选；回收站可恢复或彻底删除

**动态与互动**
- 图文动态配图发布，按年筛选 + 时间筛选（今天 / 昨天 / 近 7 天 / 近 30 天 + 自定义日期，逐段校验、回车即筛）
- 评论与一层楼中楼回复（显示「回复 @某人」）；「日常记录」照片只给管理员汇总，不混入画廊
- 站内通知中心（顶栏铃铛）：六类事件（查看申请 / 审批结果 / 评论 / 回复 / 照片被删 / 审核结果），未读红点、分组筛选、单条删除、一键清空，点击直达对应锚点
- 交换图片：向任意用户申请查看，对方审批后可浏览其全部已发布图片（含私有），可随时撤销授权

**存储与安全**
- 本地磁盘 + 任意数量 S3 兼容桶（R2 / OSS / COS / MinIO 等），每张图记录真实位置；上传图片与动态图片可分别指定落点
- 存储用量卡片、多桶延迟探测、任意两位置之间互迁、每小时自动同步（桶 → 站）与双向手动对账
- Redis 可选：多地址主备切换 / 同时读写，未启用时降级进程内存
- 超级管理员 / 管理员 / 普通用户三级；公开 / 友链 / 私有三级可见性；所有直链经后端鉴权防 IDOR
- 全站登录、登录限流、SSRF 与路径穿越防护、会话吊销；首注册门控 `SETUP_TOKEN`
- 流式响应在客户端中断时安全销毁源流，不抛 `ERR_INVALID_STATE`

**界面与主题**
- 三套内置皮肤，均按 `html[data-skin]` 严格隔离、互不影响：
  - **水墨**：原版宣纸与朱砂气质，宋体标题、暖白纸面、水墨底图；深色模式压暗底图保证对比度
  - **水墨新版**：DawnUI 风格的玻璃工作台，六列网格、常驻文件名信息条、渐入画廊与悬停光效
  - **液态玻璃**：基于 `liquid-glass-react` 的液态玻璃材质，顶栏 Dock（透明背景）、侧栏、工具栏与卡片均由折射玻璃层渲染，配合背景模糊、高光描边与色散
- 顶栏调色板菜单可随时切换皮肤（写入 Cookie 记住本机选择）；超级管理员可在「站点设置 → 默认界面主题」或调色板菜单底部「将当前主题设为站点默认」，未单独选择过主题的访客跟随站点默认，已选过的用户不受影响；默认主题会在菜单名称后标注「默认」
- 自定义主题导入：支持 JSON / CSS / zip 压缩包，覆盖 CSS 颜色变量，仅存于当前浏览器 localStorage、仅本机生效，可一键移除恢复当前皮肤默认配色
- 水墨 / 水墨新版统一 de-ai 细节：8px 间距节奏、中性表面、1.5px 线性图标、等宽数字；信息条标签保留语义配色

**运维与备份**
- 站点设置保存即生效；后台整包备份还原；`manage.sh` 19 项运维菜单；`/api/health` 健康检查

## 快速开始

镜像由 GitHub Actions 构建发布到 GHCR，服务器上无需本地构建。

```bash
# 一键安装（自动装 Docker、拉镜像、启动，再引导注册站长账号）
curl -fsSL https://raw.githubusercontent.com/YsSZ-INK/ImageHub/main/install.sh | bash
```

```bash
# 或 Docker Compose
git clone https://github.com/YsSZ-INK/ImageHub.git && cd ImageHub
cp .env.example .env          # 修改 SITE_URL 与 AUTH_SECRET
docker compose pull web && docker compose up -d
curl http://localhost:3000/api/health   # {"ok":true,"db":"up"}
```

默认只监听 `127.0.0.1`，本机打开 `http://localhost:3000`，**第一个注册的账号自动成为超级管理员**。外网访问把 `.env` 的 `BIND_IP` 改为 `0.0.0.0`，或用 Nginx/Caddy 反代加 HTTPS（设 `TRUST_PROXY=1`）。

## 环境变量

见 [.env.example](.env.example)，关键项：

| 变量 | 说明 |
| --- | --- |
| `SITE_URL` | 站点对外地址，用于生成站内链接 |
| `AUTH_SECRET` | 会话密钥，`openssl rand -base64 32` 生成 |
| `POSTGRES_PASSWORD` | 数据库密码（Docker 由 compose 拼接连接串） |
| `DATABASE_URL` | 本地开发为 `file:./dev.db` |
| `SETUP_TOKEN` | 可选首注册门控，防公网抢注超管 |
| `BIND_IP` / `PORT` | 监听地址与端口，默认 `127.0.0.1:3000` |
| `MAX_UPLOAD_MB` | 图片单文件上限天花板（取与界面设置的较小值） |
| `REDIS_URL` | 可选，支持逗号分隔多地址 |
| `R2_SYNC_INTERVAL_MS` | 存储自动同步间隔，默认 3600000，最小 10000 |
| `TRUST_PROXY` | 反代后设为 `1`，按真实客户端 IP 限流 |

## 存储

新上传只写当前设置的落点，已有文件永远按记录的位置读取。某处写对象存储失败会自动降级写本地并邮件提醒超管。

- **迁移**：后台「存储迁移」在任意两位置之间逐张或整库搬图，后台执行、实时进度，失败留在原处可重跑续迁
- **自动同步**：默认每小时「桶 → 站」，只增删数据库记录，绝不上传本地文件；迁移中暂停
- **手动对账**：双向差异清单（站有桶无 / 桶有站无），逐张确认后再决定清理、收录或删除

## 本地开发

```bash
npm install
npm run db:push     # SQLite 建表（prisma/dev.db）
npm run dev         # http://localhost:3000
npm run check       # 类型检查 + 单元测试（vitest）
```

生产用 PostgreSQL（`prisma/schema.prisma`），本地用 SQLite（`prisma/schema.dev.prisma`），模型一致。改模型后本地跑 `npm run db:push`，生产执行迁移：

```bash
DATABASE_URL="postgresql://..." npx prisma migrate deploy --schema prisma/schema.prisma
```

两条待应用迁移：`20270101120000_add_notifications`（站内通知表）、`20270102000000_add_image_original`（图片原件字段）。

## 常用运维

```bash
cd ~/ImageHub && bash manage.sh     # 交互菜单（19 项，也支持子命令如 manage.sh update）
```

- **忘记密码**：`bash manage.sh password` 按邮箱重置为 `Admin123456`
- **备份**：后台「站点设置 → 备份与还原」整包下载，或 `manage.sh backup` / `manage.sh cron`
- **数据卷**：`imagehub_postgres_data`（数据库）、`imagehub_storage_data`（图片与视频）

## 目录结构

```
imagehub/
├── prisma/            # PostgreSQL / SQLite 两套 schema 与迁移
├── src/app/           # 页面与 API 路由（App Router）
├── src/components/    # 画廊、灯箱、大屏轮播、通知、分页、上传、迁移、设置、皮肤与皮肤切换
├── src/server/        # 图片 / 动态与评论 / 通知 / 授权 / 迁移 / 对账 / 同步 / 分片
├── src/lib/           # 会话、校验、存储驱动、缓存、限流、皮肤、自定义主题解析
├── install.sh / manage.sh
└── Dockerfile / docker-compose.yml
```

## 第三方致谢

液态玻璃皮肤使用 [liquid-glass-react](https://github.com/rdev/liquid-glass-react)；水墨新版 / 液态玻璃的交互与渐显效果参考 [DawnUI](https://github.com/csuyincs-creator/dawnui) 的交互模式；部分基础组件参考 [shadcn/ui](https://github.com/shadcn-ui/ui)。完整许可文本见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 许可

本项目基于 [GPL-3.0](LICENSE) 协议开源。
