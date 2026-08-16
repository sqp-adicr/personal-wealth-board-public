#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if ! command -v docker >/dev/null 2>&1; then
  echo "未找到 Docker。请先安装并启动 Docker Desktop，然后重新运行本脚本。"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "当前 Docker 没有 compose 功能，请升级 Docker Desktop 后重试。"
  exit 1
fi

cd "$PROJECT_DIR"
mkdir -p data
docker compose up -d --build

echo
echo "Wealth Board Watchlist 已启动："
echo "  本机：http://localhost:3100/watchlist"
echo "  局域网：http://$(hostname).local:3100/watchlist"
echo
echo "容器会自动重启，财报发布状态每 24 小时核对一次。"
