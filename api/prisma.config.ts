import "dotenv/config";
import { defineConfig } from "prisma/config";
import { buildDatabaseUrl } from "./src/db-url";

// prisma generate（Docker build 時）は DB 情報なしで動かしたいので、未設定ならダミーURLにする
function urlOrPlaceholder(): string {
  try {
    return buildDatabaseUrl();
  } catch {
    return "postgresql://placeholder:placeholder@localhost:5432/placeholder";
  }
}

// prisma CLI（migrate deploy など）が使う設定
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: urlOrPlaceholder(),
  },
});
