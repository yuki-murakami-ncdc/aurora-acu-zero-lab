#!/usr/bin/env bash
# 自動一時停止 / 再開の RDS イベント（RDS-EVENT-0370〜0374 など）を直近 N 分ぶん表示する
#   usage: ./scripts/pause-events.sh [minutes=120] [instance-id]
set -euo pipefail
MINUTES="${1:-120}"
INSTANCE_ID="${2:-acu-zero-lab-writer}"

aws rds describe-events \
  --source-type db-instance \
  --source-identifier "$INSTANCE_ID" \
  --duration "$MINUTES" \
  --query 'Events[].[Date,Message]' \
  --output table
