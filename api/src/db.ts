import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";
import { buildDatabaseUrl } from "./db-url.js";

/**
 * 実験用に環境変数でプールの挙動を切り替えられるようにしている。
 *
 *   DB_POOL_MAX              最大接続数（デフォルト 5）
 *   DB_POOL_MIN              常に維持する接続数（デフォルト 0）
 *                            → 1 以上にすると「張りっぱなし」になり Aurora は一時停止しない
 *   DB_POOL_IDLE_TIMEOUT_MS  アイドル接続を閉じるまでの時間（デフォルト 10000 = pg のデフォルト）
 *                            → 0 にするとアイドル接続を閉じない（張りっぱなし）
 *   DB_CONNECT_TIMEOUT_MS    接続確立のタイムアウト（デフォルト 30000）
 *                            → Aurora の再開は通常 ~15 秒、24h 以上停止していると 30 秒以上かかることがある
 */
const num = (v: string | undefined, d: number) => (v === undefined || v === "" ? d : Number(v));

export const poolConfig = {
  max: num(process.env.DB_POOL_MAX, 5),
  min: num(process.env.DB_POOL_MIN, 0),
  idleTimeoutMillis: num(process.env.DB_POOL_IDLE_TIMEOUT_MS, 10_000),
  connectionTimeoutMillis: num(process.env.DB_CONNECT_TIMEOUT_MS, 30_000),
};

const url = new URL(buildDatabaseUrl());
const useSsl = url.searchParams.get("sslmode") === "require";
url.searchParams.delete("sslmode"); // ssl は下の ssl オプションで明示する

export const pool = new pg.Pool({
  connectionString: url.toString(),
  ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  // pg_stat_activity で自分の接続を見分けられるようにする
  application_name: "acu-zero-api",
  ...poolConfig,
});

pool.on("connect", () => log("pool: connect", poolStats()));
pool.on("remove", () => log("pool: remove", poolStats()));
pool.on("error", (err) => log("pool: error", { message: err.message }));

export const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

export function poolStats() {
  return {
    total: pool.totalCount, // プールが持っている物理接続の数（= Aurora から見た接続数）
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  };
}

export function log(msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), msg, ...extra }));
}

/**
 * 一時停止中の Aurora は最初の接続で再開する（~15 秒）。
 * 再開中は接続エラーになることがあるので、接続系のエラーだけリトライする。
 * 認証エラーなどはリトライしない（AWS ドキュメントの推奨に従う）。
 */
// Prisma はドライバのエラーを "Can't reach database server" (P1001) などに包み直すので、両方で判定する
const RETRYABLE =
  /Can't reach database server|ECONNREFUSED|ECONNRESET|ETIMEDOUT|timeout|Connection terminated|the database system is starting up|57P03|P1001|P1002|P1017/i;

export async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const message = err instanceof Error ? err.message : String(err);
      if (!RETRYABLE.test(message) || i === attempts) throw err;
      const wait = 1000 * 2 ** (i - 1);
      log("db: retry", { attempt: i, wait, message });
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr;
}
