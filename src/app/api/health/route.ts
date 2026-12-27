import { prisma } from "@/lib/prisma";
import { createSharedQuery, healthResponse } from "@/lib/health";

/**
 * GET /api/health — жив ли сервер и отвечает ли база (#120). На него смотрят
 * HEALTHCHECK образа, скрипт выкладки и workflow Uptime. Под лимиты частоты
 * не подведён: проверка не должна блокировать сама себя.
 *
 * Запрос к базе — single-flight (#215): параллельные проверки ждут один
 * живой запрос. Без этого N одновременных опросов при зависшей базе занимают
 * все соединения пула, и пользовательские запросы ждут за health-чеками.
 */
const sharedQuery = createSharedQuery(() => prisma.$queryRaw`SELECT 1`);

export async function GET(): Promise<Response> {
  return healthResponse(sharedQuery, 2000);
}
