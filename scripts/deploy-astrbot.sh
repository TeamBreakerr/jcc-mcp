#!/bin/sh
# 把金铲铲 MCP 部署到 OrbStack 虚拟机里的 AstrBot 容器。
# 代码放在 AstrBot 数据卷的 jcc-mcp/app，状态（掌盟会话、默认账号、QQ 绑定）放在 jcc-mcp/state。
# 同时安装 astrbot/astrbot_plugin_jcc 插件，由它把真实发消息人写进工具调用。QQ 绑定只在容器里产生，不从 Mac 同步。
# 默认不覆盖容器里已有的状态，因为容器会自行续期凭证；在 Mac 上重新扫码登录后加 --sync-state。
set -eu

MACHINE=${ASTRBOT_MACHINE:-ubuntu}
CONTAINER=${ASTRBOT_CONTAINER:-astrbot}
HOST_DATA=${ASTRBOT_HOST_DATA:-/home/teambreaker/astrbot/data}
BOT_DATA=${ASTRBOT_BOT_DATA:-/AstrBot/data}
STATE_SRC=${JCC_STATE_DIR:-$HOME/.local/share/jcc-mcp}

case "${1:-}" in
  "") SYNC_STATE=0 ;;
  --sync-state) SYNC_STATE=1 ;;
  *) echo "用法：$0 [--sync-state]" >&2; exit 2 ;;
esac

REPO=$(cd "$(dirname "$0")/.." && pwd)

orb -m "$MACHINE" sh -s -- "$REPO" "$HOST_DATA/jcc-mcp" "$STATE_SRC" "$SYNC_STATE" "$HOST_DATA/plugins" <<'EOF'
set -eu
repo=$1 dest=$2 state=$3 sync=$4 plugins=$5
mkdir -p "$dest/app" "$dest/state/secrets"
chmod 700 "$dest/state" "$dest/state/secrets"
for f in server.mjs public.mjs player.mjs battle.mjs simlink.mjs fightlab-map.json bindings.mjs query.mjs package.json package-lock.json; do
  cp "$repo/$f" "$dest/app/$f.tmp" && mv "$dest/app/$f.tmp" "$dest/app/$f"
done
copy_state() {
  if [ -f "$1" ] && { [ "$sync" = 1 ] || [ ! -f "$2" ]; }; then
    cp "$1" "$2.tmp" && chmod 600 "$2.tmp" && mv "$2.tmp" "$2"
    echo "已同步 $(basename "$2")"
  fi
}
copy_state "$state/secrets/mlol-session.json" "$dest/state/secrets/mlol-session.json"
copy_state "$state/profile.json" "$dest/state/profile.json"
rm -f "$dest/app/friends.mjs"
mkdir -p "$plugins/astrbot_plugin_jcc"
for f in main.py metadata.yaml; do
  cp "$repo/astrbot/astrbot_plugin_jcc/$f" "$plugins/astrbot_plugin_jcc/$f.tmp" && mv "$plugins/astrbot_plugin_jcc/$f.tmp" "$plugins/astrbot_plugin_jcc/$f"
done
EOF

orb -m "$MACHINE" docker exec -w "$BOT_DATA/jcc-mcp/app" "$CONTAINER" \
  npm ci --omit=optional --ignore-scripts --no-audit --no-fund
echo "代码已部署到 $CONTAINER:$BOT_DATA/jcc-mcp/app，插件在 $BOT_DATA/plugins/astrbot_plugin_jcc；重启 AstrBot 后生效"
