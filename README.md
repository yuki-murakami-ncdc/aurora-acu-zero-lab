# aurora-acu-zero-lab

Aurora Serverless v2 の **0 ACU（自動一時停止）** が、どんなときに止まり、どんなときに止まらないのかを確かめるための検証用リポジトリです。

- インフラ: AWS CDK (TypeScript) — VPC / Aurora Serverless v2 (PostgreSQL 18.6) / ECS Fargate + ALB / CloudWatch ダッシュボード
- API: Hono (`@hono/node-server`)
- ORM: Prisma ORM 7 + `@prisma/adapter-pg`（`pg` の Pool を自前で渡す構成）

```
.
├── api/                 # Hono + Prisma の API（Docker イメージとして ECS にデプロイ）
├── infra/               # CDK
├── scripts/             # 観察用スクリプト（ACU 監視・RDS イベント・レイテンシ計測）
└── docker-compose.yml   # ローカル検証用 Postgres
```

## 実験パラメータ

`cdk deploy -c key=value` で切り替えます。

| context | デフォルト | 意味 |
|---|---|---|
| `healthCheckPath` | `/health` | ALB ヘルスチェック先。`/health/deep` にすると毎回 `SELECT 1` する |
| `poolMin` | `0` | pg Pool の `min`。1 以上で接続を常時保持する |
| `poolIdleTimeoutMs` | `10000` | pg Pool の `idleTimeoutMillis`。`0` でアイドル接続を閉じない |
| `secondsUntilAutoPause` | `300` | 接続ゼロになってから一時停止するまでの秒数（300〜86400） |

```bash
# 例: 「張りっぱなし」パターン
npx cdk deploy -c poolIdleTimeoutMs=0
# 例: ヘルスチェックが DB を叩くパターン
npx cdk deploy -c healthCheckPath=/health/deep
```

## API

| path | DB に触る？ | 説明 |
|---|---|---|
| `GET /health` | No | 浅いヘルスチェック |
| `GET /health/deep` | Yes | `SELECT 1` |
| `GET /todos` / `POST /todos` | Yes | サンプル CRUD |
| `GET /debug/pool` | No | Pool の `total / idle / waiting` |
| `GET /debug/connections` | Yes | `pg_stat_activity` の集計 |

## 片付け

```bash
cd infra && npx cdk destroy
```

ALB と Fargate は時間課金なので、検証が終わったら必ず削除してください。

## ライセンス

MIT
