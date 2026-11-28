#!/usr/bin/env bash
# Aurora writer の ACU と接続数を 1 分ごとに表示する
#   usage: ./scripts/watch-acu.sh [instance-id]
set -euo pipefail
INSTANCE_ID="${1:-acu-zero-lab-writer}"

# GNU date / BSD date(macOS) 両対応
ago() { date -u -d "$1 minutes ago" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -v-"$1"M +%Y-%m-%dT%H:%M:%SZ; }
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

stat() {
  aws cloudwatch get-metric-statistics \
    --namespace AWS/RDS --metric-name "$1" \
    --dimensions Name=DBInstanceIdentifier,Value="$INSTANCE_ID" \
    --start-time "$(ago 3)" --end-time "$(now)" --period 60 \
    --statistics "$2" \
    --query "sort_by(Datapoints,&Timestamp)[-1].$2" --output text
}

printf "%-20s %8s %8s %12s\n" "time(local)" "ACU(min)" "ACU(max)" "connections"
while true; do
  printf "%-20s %8s %8s %12s\n" "$(date +%H:%M:%S)" \
    "$(stat ServerlessDatabaseCapacity Minimum)" \
    "$(stat ServerlessDatabaseCapacity Maximum)" \
    "$(stat DatabaseConnections Maximum)"
  sleep 60
done
