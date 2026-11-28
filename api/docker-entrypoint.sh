#!/bin/sh
set -e

# 起動時にマイグレーションを流す（ハンズオン用の簡易構成）
# ※ migrate deploy 実行時にも Aurora は再開する。タスクの起動・入れ替えのたびに DB が起動する点に注意
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  attempt=0
  until npx prisma migrate deploy; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 5 ]; then
      echo '{"msg":"prisma migrate deploy failed after 5 attempts"}'
      exit 1
    fi
    echo "{\"msg\":\"prisma migrate deploy retry\",\"attempt\":$attempt}"
    sleep 15
  done
fi

exec node dist/index.js
