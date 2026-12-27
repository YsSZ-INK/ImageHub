#!/usr/bin/env bash
# ============================================================
# ImageHub 站点管理脚本
#
# 用法（在安装目录内执行）：
#   bash manage.sh          # 进入交互菜单
#   bash manage.sh update   # 直接执行子命令（可省略菜单）
#
# 子命令：update | uninstall | port | siteurl | password | admin(role)
#         | users | service | logs | backup | restore | cron | expose
#         | cleanup | info | redis | db | pull | recreate
# ============================================================
set -euo pipefail

log()  { printf '\033[1;32m[ImageHub]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[提示]\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m[失败]\033[0m %s\n' "$*" >&2; exit 1; }

# ---------- 环境 ----------
SUDO=""
if [ "$(id -u)" != "0" ]; then
  docker info >/dev/null 2>&1 || SUDO="sudo"
fi
command -v docker >/dev/null 2>&1 || err "未检测到 docker，请先安装 Docker"

INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$INSTALL_DIR"
[ -f docker-compose.yml ] || err "请在 ImageHub 安装目录内运行（未找到 docker-compose.yml）"
[ -f .env ] || err "缺少 .env，请先运行 install.sh 完成安装"

get_env() { grep -E "^${1}=" .env 2>/dev/null | tail -n1 | cut -d= -f2- | tr -d '"' | tr -d "'" || true; }
PORT="$(get_env PORT)";      PORT="${PORT:-3000}"
SITE_URL="$(get_env SITE_URL)"
BIND_IP="$(get_env BIND_IP)"; BIND_IP="${BIND_IP:-127.0.0.1}"
BACKUP_DIR="$INSTALL_DIR/backups"
mkdir -p "$BACKUP_DIR"

dc() { ${SUDO} docker compose "$@"; }

# 等待健康检查就绪（参数：端口）
wait_health() {
  local p="$1"
  for _ in $(seq 1 30); do
    curl -fsS --max-time 2 "http://127.0.0.1:${p}/api/health" 2>/dev/null | grep -q '"ok":true' && return 0
    sleep 2
  done
  return 1
}

# ---------- 本项目镜像的归属标识 ----------
# 清理时只删属于本项目的悬空镜像（旧版本），其他项目的镜像与构建缓存一律不动：
#   1) ghcr 拉取的镜像：更新后旧版失去 tag 成为悬空镜像，其 RepoDigests 仍含本仓库路径
#   2) 本地 compose build 的镜像：通过 Dockerfile 中的 source label 识别
IMAGE_REPO="yssz-ink/imagehub"
# 镜像引用与 compose 保持同一来源：.env 设置了 IMAGEHUB_IMAGE（固定 digest / 版本标签）时以它为准
IMAGE_REF="$(get_env IMAGEHUB_IMAGE)"; IMAGE_REF="${IMAGE_REF:-ghcr.io/${IMAGE_REPO}:latest}"
IMAGE_LABEL_KEY="org.opencontainers.image.source"
IMAGE_LABEL_VAL="https://github.com/YsSZ-INK/ImageHub"

prune_project_images() {
  local removed=0 id digests label
  for id in $(${SUDO} docker images --filter dangling=true -q); do
    digests="$(${SUDO} docker inspect "$id" --format '{{join .RepoDigests " "}}' 2>/dev/null || true)"
    label="$(${SUDO} docker inspect "$id" --format "{{index .Config.Labels \"${IMAGE_LABEL_KEY}\"}}" 2>/dev/null || true)"
    if printf '%s' "$digests" | grep -qi "$IMAGE_REPO" || [ "$label" = "$IMAGE_LABEL_VAL" ]; then
      ${SUDO} docker rmi -f "$id" >/dev/null 2>&1 && removed=$((removed+1)) || true
    fi
  done
  log "已清理本项目旧镜像 ${removed} 个（其他项目的镜像与缓存未受影响）"
}

# web 容器挂载的存储卷名（动态获取，避免项目名不一致）
storage_volume() {
  dc ps -q web >/dev/null 2>&1 || return 1
  ${SUDO} docker inspect "$(dc ps -q web)" --format '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}{{"\n"}}{{end}}{{end}}' | head -n1
}

confirm() { # confirm 提示语 [默认no]
  local ans=""
  read -rp "$1 [y/N]: " ans || ans=""
  case "${ans:-N}" in [yY]|[yY][eE][sS]) return 0 ;; *) return 1 ;; esac
}

# ---------- 1. 更新 ----------
# install.sh 安装的站点没有 .git，无法 git pull；update 时自动重新下载最新 manage.sh 与 docker-compose.yml
REPO_RAW="https://raw.githubusercontent.com/YsSZ-INK/ImageHub/main"
REPO_CDN="https://cdn.jsdelivr.net/gh/YsSZ-INK/ImageHub@main"

fetch_latest() { # $1=仓库相对路径 $2=输出临时文件
  curl -fsSL --max-time 20 "$REPO_RAW/$1" -o "$2" 2>/dev/null \
    || curl -fsSL --max-time 20 "$REPO_CDN/$1" -o "$2" 2>/dev/null
}

# 下载到临时文件校验后 mv 覆盖：rename 保留旧 inode，覆盖正在运行的脚本自身也安全
self_update_files() {
  [ -d .git ] && return 0 # git clone 安装：更新走 git pull，无需下载
  log "install.sh 安装模式：检查管理脚本与 compose 文件更新 …"
  for f in manage.sh docker-compose.yml; do
    if fetch_latest "$f" "$f.new" && [ -s "$f.new" ]; then
      if { [ "$f" = "manage.sh" ] && head -n1 "$f.new" | grep -q "bash"; } ||
        { [ "$f" = "docker-compose.yml" ] && grep -q "^services:" "$f.new"; }; then
        mv -f "$f.new" "$f"
        [ "$f" = "manage.sh" ] && chmod +x manage.sh
        log "$f 已更新为最新版"
      else
        rm -f "$f.new"; warn "$f 下载内容异常，保留原文件"
      fi
    else
      rm -f "$f.new"; warn "$f 下载失败（网络原因），保留原文件，不影响本次镜像更新"
    fi
  done
}

do_update() {
  self_update_files
  log "拉取最新镜像 …"
  dc pull web
  log "重启服务 …"
  dc up -d
  log "清理本项目旧版本镜像 …"
  prune_project_images
  log "等待服务就绪 …"
  if wait_health "$PORT"; then
    log "更新完成：http://127.0.0.1:${PORT}"
  else
    warn "健康检查超时，请执行 bash manage.sh logs 查看日志"
  fi
}

# ---------- 2. 卸载 ----------
do_uninstall() {
  warn "卸载将永久删除：容器、镜像、数据库（用户/图片记录）与全部图片文件，不可恢复！"
  confirm "确认彻底卸载 ImageHub？" || { log "已取消"; return; }
  read -rp "再次输入 YES 确认：" ans || ans=""
  [ "$ans" = "YES" ] || { log "已取消"; return; }
  dc down -v --rmi all
  if confirm "同时删除安装目录（$INSTALL_DIR，含 backups/ 备份文件）？"; then
    cd /
    rm -rf "$INSTALL_DIR"
    log "已删除安装目录"
  else
    log "安装目录已保留（backups/ 中的备份仍可用）"
  fi
  log "卸载完成"
}

# ---------- 3. 更改端口 ----------
do_port() {
  echo "当前端口：${PORT}（绑定地址 ${BIND_IP}）"
  read -rp "请输入新端口 [1-65535]：" np || np=""
  case "$np" in ''|*[!0-9]*) err "端口必须是数字" ;; esac
  [ "$np" -ge 1 ] && [ "$np" -le 65535 ] || err "端口需在 1-65535 之间"
  sed -i.bak "s/^PORT=.*/PORT=\"${np}\"/" .env && rm -f .env.bak
  grep -qE '^PORT=' .env || printf 'PORT="%s"\n' "$np" >> .env
  # SITE_URL 若带旧端口则同步替换
  if [ -n "$SITE_URL" ] && printf '%s' "$SITE_URL" | grep -qE ":[0-9]+$"; then
    sed -i.bak "s|:${PORT}$|:${np}|" .env && rm -f .env.bak
    log "SITE_URL 已同步为 $(get_env SITE_URL)"
  fi
  log "应用新端口（重建 web 容器）…"
  dc up -d
  if wait_health "$np"; then
    log "端口已改为 ${np}"
  else
    warn "健康检查超时，请查看日志：bash manage.sh logs"
  fi
}

# ---------- 4. 修改站点地址 ----------
do_siteurl() {
  echo "当前站点地址：${SITE_URL:-（未配置）}"
  read -rp "新地址（含 http:// 或 https://）：" nu || nu=""
  case "$nu" in http://*|https://*) ;; *) err "地址需以 http:// 或 https:// 开头" ;; esac
  sed -i.bak "s|^SITE_URL=.*|SITE_URL=\"${nu}\"|" .env && rm -f .env.bak
  grep -qE '^SITE_URL=' .env || printf 'SITE_URL="%s"\n' "$nu" >> .env
  log "应用新地址（重建 web 容器）…"
  dc up -d
  if wait_health "$PORT"; then
    log "站点地址已改为 ${nu}（找回密码等站内邮件链接将使用新地址）"
  else
    warn "健康检查超时，请查看日志：bash manage.sh logs"
  fi
}

# ---------- 5. 重置密码 ----------
do_password() {
  read -rp "要重置密码的用户邮箱：" email || email=""
  [ -n "$email" ] || err "邮箱不能为空"
  email="${email//\'/}"
  # 随机强密码（16 位，去掉容易引起误读的 / + =）：不再使用固定的 Admin123456——
  # 该口令全网公开，重置后若用户没及时改密，等于把账号交给所有人
  local newpass
  newpass="$(openssl rand -base64 24 2>/dev/null | tr -d '\n/+=' | cut -c1-16 || true)"
  [ -n "$newpass" ] || newpass="$(head -c 96 /dev/urandom | base64 | tr -d '\n/+=' | cut -c1-16 || true)"
  [ "${#newpass}" -ge 12 ] || err "随机密码生成失败，请检查系统 openssl 或重试"
  log "生成密码哈希 …"
  HASH="$(dc exec -T web node -e "console.log(require('bcryptjs').hashSync(process.argv[1], 12))" "$newpass")"
  # 同时 tokenVersion + 1：改密后该用户全部旧 JWT 立即失效（应用层会比对令牌版本号）
  dc exec -T postgres psql -U imagehub -d imagehub -c "UPDATE \"User\" SET \"passwordHash\" = '${HASH}', \"tokenVersion\" = \"tokenVersion\" + 1 WHERE email = '${email}';" \
    && { log "密码已重置：${email}"; log "新密码：${newpass}"; warn "该密码只显示这一次，请立即转交给用户，并提醒其登录后在个人中心修改"; } \
    || err "重置失败，请检查邮箱是否存在（区分大小写）"
}

# ---------- 6. 角色管理（超级管理员 / 管理员 / 普通用户） ----------
do_admin() {
  read -rp "用户邮箱：" email || email=""
  email="${email//\'/}"
  [ -n "$email" ] || err "邮箱不能为空"
  echo "1) 设为超级管理员（站长级，全部权限）"
  echo "2) 设为管理员（内容管理：审核 / 统计 / 删违规）"
  echo "3) 降为普通用户"
  read -rp "选择 [1-3]：" c || c=""
  case "$c" in
    1) ROLE="SUPERADMIN" ;;
    2) ROLE="ADMIN" ;;
    3) ROLE="USER" ;;
    *) err "无效选择" ;;
  esac
  # 保护：撤销超级管理员前，确认站点还有其他超级管理员（至少保留一个）
  if [ "$ROLE" != "SUPERADMIN" ]; then
    local is_super total
    is_super="$(dc exec -T postgres psql -U imagehub -d imagehub -tAc "SELECT COUNT(*) FROM \"User\" WHERE role = 'SUPERADMIN' AND email = '${email}';" | tr -d '[:space:]')"
    if [ "$is_super" = "1" ]; then
      total="$(dc exec -T postgres psql -U imagehub -d imagehub -tAc "SELECT COUNT(*) FROM \"User\" WHERE role = 'SUPERADMIN';" | tr -d '[:space:]')"
      [ "${total:-0}" -le 1 ] && err "站点至少保留一个超级管理员：请先把其他人设为超级管理员"
    fi
  fi
  dc exec -T postgres psql -U imagehub -d imagehub -c "UPDATE \"User\" SET role = '${ROLE}' WHERE email = '${email}';" \
    && log "已将 ${email} 设为 ${ROLE}（对方重新登录后生效）" \
    || err "操作失败，请检查邮箱是否存在"
}

# ---------- 7. 用户列表 ----------
do_users() {
  echo "──────────── 用户列表（最多 50 条，新注册在前）────────────"
  dc exec -T postgres psql -U imagehub -d imagehub -P pager=off -c \
    "SELECT email, name, role, status,
            (SELECT COUNT(*) FROM \"Image\" i WHERE i.\"userId\" = u.id AND i.\"deletedAt\" IS NULL) AS images,
            to_char(\"createdAt\", 'YYYY-MM-DD') AS registered
     FROM \"User\" u ORDER BY \"createdAt\" DESC LIMIT 50;"
}

# ---------- 8. 服务控制 ----------
do_service() {
  echo "1) 启动  2) 停止  3) 重启"
  read -rp "选择 [1-3]：" c || c=""
  case "$c" in
    1) dc up -d; log "已启动" ;;
    2) dc stop;  log "已停止（数据保留）" ;;
    3) dc restart; log "已重启" ;;
    *) err "无效选择" ;;
  esac
}

# ---------- 9. 日志 ----------
do_logs() {
  dc logs -f web --tail 100
}

# ---------- 10. 备份 ----------
do_backup() {
  local ts; ts="$(date +%Y%m%d-%H%M%S)"
  log "导出数据库 …"
  dc exec -T postgres pg_dump -U imagehub imagehub | gzip > "$BACKUP_DIR/db-${ts}.sql.gz"
  log "打包存储文件（图片/视频）…"
  local vol; vol="$(storage_volume)" || err "web 容器未运行，无法定位存储卷"
  ${SUDO} docker run --rm -v "${vol}":/data -v "$BACKUP_DIR":/backup alpine \
    tar czf "/backup/storage-${ts}.tar.gz" -C /data .
  log "备份完成（$BACKUP_DIR）："
  ls -lh "$BACKUP_DIR" | grep "$ts" || true
  warn "建议同时把备份文件下载到本机保存"
}

# ---------- 11. 还原 ----------
do_restore() {
  [ -d "$BACKUP_DIR" ] && ls "$BACKUP_DIR"/db-*.sql.gz >/dev/null 2>&1 || err "backups/ 中没有本脚本生成的备份"
  echo "可用备份（按时间倒序）："
  local i=1 files=()
  while IFS= read -r f; do files+=("$f"); echo "  $i) $(basename "$f")"; i=$((i+1)); done \
    < <(ls -1t "$BACKUP_DIR"/db-*.sql.gz)
  read -rp "选择要还原的备份序号：" n || n=""
  case "$n" in ''|*[!0-9]*) err "无效序号" ;; esac
  [ "$n" -ge 1 ] && [ "$n" -le "${#files[@]}" ] || err "无效序号"
  local dbf="${files[$((n-1))]}"
  local ts; ts="$(basename "$dbf" | sed 's/^db-//; s/\.sql\.gz$//')"
  local stf="$BACKUP_DIR/storage-${ts}.tar.gz"
  [ -f "$stf" ] || err "缺少配套的存储备份：storage-${ts}.tar.gz"
  warn "还原将把站点数据回滚到备份时刻，当前全部数据会被覆盖！"
  confirm "确认还原 $(basename "$dbf")？" || { log "已取消"; return; }
  log "停止 web 容器 …"
  dc stop web
  log "重建数据库 …"
  dc exec -T postgres psql -U imagehub -d postgres \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='imagehub' AND pid <> pg_backend_pid();" \
    -c "DROP DATABASE IF EXISTS imagehub;" \
    -c "CREATE DATABASE imagehub OWNER imagehub;"
  gunzip -c "$dbf" | dc exec -T postgres psql -U imagehub -d imagehub -q
  log "还原存储文件 …"
  local vol; vol="$(storage_volume)" || err "无法定位存储卷（web 容器停止状态）"
  ${SUDO} docker run --rm -v "${vol}":/data -v "$BACKUP_DIR":/backup alpine \
    sh -c "find /data -mindepth 1 -delete && tar xzf /backup/$(basename "$stf") -C /data"
  log "启动服务 …"
  dc up -d
  if wait_health "$PORT"; then log "还原完成：http://127.0.0.1:${PORT}"; else warn "健康检查超时，请查看日志"; fi
}

# ---------- 12. 每日自动备份定时任务 ----------
do_cron() {
  if crontab -l 2>/dev/null | grep -qF "manage.sh backup"; then
    log "已存在每日自动备份任务："
    crontab -l | grep -F "manage.sh backup"
    if confirm "移除该定时任务？"; then
      crontab -l | grep -vF "manage.sh backup" | crontab -
      log "已移除自动备份任务"
    fi
    return
  fi
  warn "将在系统 crontab 安装：每天 04:00 执行 bash manage.sh backup（数据库 + 图片，存入 backups/，日志 backups/backup.log）"
  [ -n "$SUDO" ] && warn "当前 docker 需要 sudo：请确保该用户 sudo 免密，否则 cron 中的备份会失败"
  confirm "安装每日自动备份？" || { log "已取消"; return; }
  ( crontab -l 2>/dev/null; echo "0 4 * * * cd ${INSTALL_DIR} && bash manage.sh backup >> ${BACKUP_DIR}/backup.log 2>&1" ) | crontab -
  log "已安装：每天 04:00 自动备份（crontab -l 可查看）"
}

# ---------- 13. 对外开放 / 仅本机 ----------
do_expose() {
  echo "当前绑定地址：${BIND_IP}"
  echo "1) 仅本机可访问（127.0.0.1，推荐配合反向代理）"
  echo "2) 对外网开放（0.0.0.0，所有网卡可直接访问，建议配合防火墙限源）"
  read -rp "选择 [1-2]：" c || c=""
  case "$c" in
    1) NEW="127.0.0.1" ;;
    2) NEW="0.0.0.0"; warn "开放后端口将直接暴露在公网" ;;
    *) err "无效选择" ;;
  esac
  sed -i.bak "s/^BIND_IP=.*/BIND_IP=\"${NEW}\"/" .env && rm -f .env.bak
  grep -qE '^BIND_IP=' .env || printf 'BIND_IP="%s"\n' "$NEW" >> .env
  dc up -d
  log "已应用：绑定地址 ${NEW}"
}

# ---------- 14. 清理 ----------
do_cleanup() {
  log "清理本项目旧版本镜像（其他项目不受影响）…"
  prune_project_images
  log "当前 Docker 磁盘占用："
  ${SUDO} docker system df
}

# ---------- 15. 站点信息 ----------
do_info() {
  echo "──────────── ImageHub 站点信息 ────────────"
  echo "  安装目录：$INSTALL_DIR"
  echo "  访问地址：${SITE_URL:-（未配置）}"
  echo "  端口绑定：${BIND_IP}:${PORT} → 容器 3000"
  echo "  绑定含义：127.0.0.1=仅本机（外网打不开） / 0.0.0.0=对外网开放"
  echo "  备份目录：$BACKUP_DIR"
  echo "  容器状态："
  dc ps
  local vol; vol="$(storage_volume)" || vol=""
  if [ -n "$vol" ]; then
    echo "  存储占用："
    ${SUDO} docker run --rm -v "${vol}":/data alpine du -sh /data 2>/dev/null | awk '{print "    图片/视频：" $1}'
  fi
  echo "────────────────────────────────────────────"
}

# ---------- 16. Redis 启用 / 停用 ----------
# 两层开关：本菜单管 redis 容器起没起；站点设置里的「Redis 缓存」开关管应用用不用。
# 任一层关闭，限流都会自动降级为进程内存，不影响站点运行。
do_redis() {
  local cur; cur="$(get_env REDIS_URL)"
  local running="未运行"
  dc --profile redis ps --status running redis >/dev/null 2>&1 && running="运行中"
  echo "当前状态：redis 容器 ${running} ｜ .env REDIS_URL：${cur:-（未设置）}"
  echo "提示：站点设置 → Redis 缓存 里的启用开关也要打开才会真正使用 Redis"
  echo "1) 启用（写入 REDIS_URL 并启动 redis 容器）"
  echo "2) 停用（停止 redis 容器，应用自动降级内存限流）"
  read -rp "选择 [1-2]：" c || c=""
  case "$c" in
    1)
      if [ -n "$cur" ]; then
        log "REDIS_URL 已设置：${cur}"
      else
        printf 'REDIS_URL="redis://redis:6379"\n' >> .env
        log "已写入 REDIS_URL=redis://redis:6379"
      fi
      log "启动 redis 容器并应用配置（web 容器将自动重建以加载环境变量）…"
      dc --profile redis up -d
      if wait_health "$PORT"; then
        log "Redis 容器已启用。请到站点设置 → Redis 缓存 打开「启用 Redis」开关并测试连接"
      else
        warn "健康检查超时，请查看日志：bash manage.sh logs"
      fi
      ;;
    2)
      dc --profile redis stop redis 2>/dev/null || true
      log "redis 容器已停止（数据保留，再次启用可恢复）"
      warn "应用连不上 Redis 会自动降级为内存限流；建议到站点设置关闭「启用 Redis」开关以消除连接失败提示"
      ;;
    *) err "无效选择" ;;
  esac
}

# ---------- 17. 数据库控制台 ----------
do_db() {
  log "进入 PostgreSQL 控制台（\\q 退出）常用表：\"User\" / \"Image\" / \"Album\" / \"Post\""
  dc exec postgres psql -U imagehub -d imagehub
}

# ---------- 18. 拉取新镜像（不重启） ----------
do_pull() {
  local old_id new_id
  old_id="$(${SUDO} docker image inspect "$IMAGE_REF" --format '{{.Id}}' 2>/dev/null || true)"
  log "拉取最新镜像（仅下载，不影响运行中的服务）…"
  dc pull web
  new_id="$(${SUDO} docker image inspect "$IMAGE_REF" --format '{{.Id}}' 2>/dev/null || true)"
  if [ -n "$old_id" ] && [ "$old_id" = "$new_id" ]; then
    log "当前已是最新版本，无需更新"
  else
    warn "已下载新版本镜像。执行 bash manage.sh update（或 recreate）应用更新"
  fi
}

# ---------- 19. 强制重建容器 ----------
do_recreate() {
  confirm "强制重建容器（应用 .env 与 compose 的最新配置，数据不受影响）？" || { log "已取消"; return; }
  dc up -d --force-recreate
  if wait_health "$PORT"; then
    log "容器已重建：http://127.0.0.1:${PORT}"
  else
    warn "健康检查超时，请查看日志：bash manage.sh logs"
  fi
}

# ---------- 菜单 ----------
menu() {
  while true; do
    echo ""
    echo "══════════ ImageHub 管理菜单 ══════════"
    echo "  1) 更新并清理旧镜像"
    echo "  2) 卸载（删除全部数据）"
    echo "  3) 更改端口"
    echo "  4) 修改站点地址"
    echo "  5) 重置用户密码"
    echo "  6) 角色管理（超级管理员 / 管理员 / 普通用户）"
    echo "  7) 用户列表"
    echo "  8) 服务 启动 / 停止 / 重启"
    echo "  9) 查看实时日志"
    echo " 10) 备份数据（数据库 + 图片）"
    echo " 11) 还原数据（从备份）"
    echo " 12) 每日自动备份定时任务（安装 / 移除）"
    echo " 13) 端口对外开放 / 仅本机 切换"
    echo " 14) 清理本项目旧镜像与查看磁盘占用"
    echo " 15) 站点信息"
    echo " 16) Redis 启用 / 停用"
    echo " 17) 数据库控制台（psql）"
    echo " 18) 拉取新镜像（不重启，检查是否有新版本）"
    echo " 19) 强制重建容器"
    echo "  0) 退出"
    read -rp "请选择 [0-19]：" c || exit 0
    case "$c" in
      1) do_update ;;
      2) do_uninstall ;;
      3) do_port ;;
      4) do_siteurl ;;
      5) do_password ;;
      6) do_admin ;;
      7) do_users ;;
      8) do_service ;;
      9) do_logs ;;
      10) do_backup ;;
      11) do_restore ;;
      12) do_cron ;;
      13) do_expose ;;
      14) do_cleanup ;;
      15) do_info ;;
      16) do_redis ;;
      17) do_db ;;
      18) do_pull ;;
      19) do_recreate ;;
      0|"") exit 0 ;;
      *) warn "无效选择" ;;
    esac
  done
}

# 支持子命令直达：bash manage.sh update
case "${1:-}" in
  update) do_update ;;
  uninstall) do_uninstall ;;
  port) do_port ;;
  siteurl|url) do_siteurl ;;
  password) do_password ;;
  admin|role) do_admin ;;
  users|list) do_users ;;
  service) do_service ;;
  logs) do_logs ;;
  backup) do_backup ;;
  restore) do_restore ;;
  cron|backup-cron) do_cron ;;
  expose) do_expose ;;
  cleanup) do_cleanup ;;
  info) do_info ;;
  redis) do_redis ;;
  db|psql) do_db ;;
  pull|check-update) do_pull ;;
  recreate) do_recreate ;;
  "") menu ;;
  *) err "未知命令：$1（可用：update/uninstall/port/siteurl/password/admin/users/service/logs/backup/restore/cron/expose/cleanup/info/redis/db/pull/recreate）" ;;
esac
