import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { log, pool, poolConfig, poolStats, prisma, withRetry } from "./db.js";

const app = new Hono();

// リクエストごとにかかった時間とプールの状態をログに出す（再開待ちの時間が見える）
app.use("*", async (c, next) => {
  const start = Date.now();
  await next();
  if (c.req.path !== "/health") {
    log("http", { method: c.req.method, path: c.req.path, status: c.res.status, ms: Date.now() - start, pool: poolStats() });
  }
});

/** 浅いヘルスチェック: DB に触らない。ALB のヘルスチェックはこちらを使う */
app.get("/health", (c) => c.json({ ok: true }));

/** 深いヘルスチェック: DB に SELECT 1 する。ALB に設定すると Aurora は一時停止しなくなる */
app.get("/health/deep", async (c) => {
  await withRetry(() => prisma.$queryRaw`SELECT 1`);
  return c.json({ ok: true, db: "reachable" });
});

app.get("/todos", async (c) => {
  const todos = await withRetry(() => prisma.todo.findMany({ orderBy: { id: "desc" }, take: 20 }));
  return c.json(todos);
});

app.post("/todos", async (c) => {
  const body = await c.req.json<{ title?: string }>().catch(() => ({}) as { title?: string });
  const title = body.title?.trim() || `todo-${Date.now()}`;
  const todo = await withRetry(() => prisma.todo.create({ data: { title } }));
  return c.json(todo, 201);
});

/** プールの状態（DB には触らないので、叩いても Aurora は起きない） */
app.get("/debug/pool", (c) => c.json({ config: poolConfig, stats: poolStats() }));

/** Aurora 側から見た接続一覧（この API 自体が接続するので Aurora は起きる） */
app.get("/debug/connections", async (c) => {
  const rows = await withRetry(
    () => prisma.$queryRaw<{ application_name: string; state: string | null; count: bigint }[]>`
      SELECT application_name, state, count(*) AS count
      FROM pg_stat_activity
      WHERE backend_type = 'client backend'
      GROUP BY application_name, state
      ORDER BY count DESC`,
  );
  return c.json(rows.map((r) => ({ ...r, count: Number(r.count) })));
});

app.onError((err, c) => {
  log("error", { message: err.message });
  return c.json({ error: err.message }, 500);
});

const port = Number(process.env.PORT ?? 3000);
const server = serve({ fetch: app.fetch, port }, () => {
  log("server: started", { port, poolConfig });
});

// ECS のタスク停止（SIGTERM）時に接続を閉じる
const shutdown = async () => {
  log("server: shutting down");
  server.close();
  await prisma.$disconnect();
  await pool.end().catch(() => {});
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
