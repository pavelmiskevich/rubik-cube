import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma";
import { Pool } from "pg";

/*
  Один клиент на процесс, а не на копию модуля. Next собирает маршруты,
  SSR-страницы и серверные действия в разные слои, каждый со своим кэшем
  модулей: кэш только «вне production» оставлял в проде минимум два
  независимых пула, и /api/health проверял не тот пул, с которым работают
  страницы (#215). То же рассуждение, что перенесло счётчики лимитов на
  globalThis в #101.
*/
const globalForPrisma = globalThis as unknown as {
  prisma?: ReturnType<typeof createClient>;
};

function createClient() {
  // Таймауты конечны: зависшая база не должна бесконечно держать соединения
  // и копить отпущенные ожиданием запросы в очереди пула (#215).
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
    connectionTimeoutMillis: 2500,
    query_timeout: 5000,
    statement_timeout: 5000,
  });
  const prismaPg = new PrismaPg(pool);

  const client = new PrismaClient({
    adapter: prismaPg,
    omit: { user: { password: true } }
  });

  return client;
}

export const prisma = (globalForPrisma.prisma ??= createClient());
