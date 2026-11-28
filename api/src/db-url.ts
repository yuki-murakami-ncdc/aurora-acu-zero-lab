/**
 * 接続先の組み立て。
 * - ローカル: DATABASE_URL をそのまま使う
 * - ECS: Secrets Manager から注入された DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD を使う
 */
export function buildDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  const { DB_HOST, DB_PORT = "5432", DB_NAME = "app", DB_USER, DB_PASSWORD } = process.env;
  if (!DB_HOST || !DB_USER || !DB_PASSWORD) {
    throw new Error("DATABASE_URL もしくは DB_HOST / DB_USER / DB_PASSWORD を設定してください");
  }
  const user = encodeURIComponent(DB_USER);
  const pass = encodeURIComponent(DB_PASSWORD);
  // Aurora PostgreSQL は SSL 接続。ハンズオンなので証明書検証は省略（本番は RDS CA バンドルで verify-full 推奨）
  return `postgresql://${user}:${pass}@${DB_HOST}:${DB_PORT}/${DB_NAME}?sslmode=require`;
}
