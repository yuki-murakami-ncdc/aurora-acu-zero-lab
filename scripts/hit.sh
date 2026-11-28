#!/usr/bin/env bash
# API を 1 回叩いて所要時間を測る（一時停止からの再開時間の計測用）
#   usage: ./scripts/hit.sh <ApiUrl> [path=/todos]
set -euo pipefail
API_URL="${1:?ApiUrl を指定してください（cdk deploy の Outputs）}"
P="${2:-/todos}"

curl -s -o /dev/null \
  -w "status=%{http_code} total=%{time_total}s\n" \
  --max-time 90 \
  "${API_URL}${P}"
