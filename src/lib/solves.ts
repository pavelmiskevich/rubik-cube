import { prisma } from "@/lib/prisma";
import { DNF, effectiveTime, type SolveResult } from "@/lib/statistics";

export interface SolveRow {
  id: string;
  timeMs: number;
  isDNF: boolean;
  isPlusTwo: boolean;
  createdAt: Date;
}

/**
 * Сборка в списках: результат для средних и момент, которым она подписана.
 * Момент — отдельно от SolveResult: правилам WCA в statistics.ts он не нужен.
 */
export interface SolveEntry extends SolveResult {
  createdAt: Date;
}

export function toSolveResults(rows: SolveRow[]): SolveEntry[] {
  return rows.map((row) => ({
    id: row.id,
    timeMs: row.timeMs,
    isDNF: row.isDNF,
    isPlusTwo: row.isPlusTwo,
    createdAt: row.createdAt,
  }));
}

export interface SolveFilter {
  /**
   * Только сборки этого урока. Без него — все сборки, и свободные, и с
   * уроков: старые сборки, записанные до появления поля, остаются здесь.
   */
  lessonSlug?: string;
}

function solveWhere(userId: string, filter: SolveFilter) {
  return {
    trainingSession: { userId },
    ...(filter.lessonSlug === undefined ? {} : { lessonSlug: filter.lessonSlug }),
  };
}

/**
 * Последние сборки пользователя в хронологическом порядке — средние читают
 * окно с конца. Из базы берутся свежие, потому что интересен хвост, а не
 * начало истории; ограничение сверху не даёт вытащить всю таблицу разом.
 *
 * `null` — база не ответила; пустой массив — сборок действительно нет.
 * Это разные состояния (#185): сбой страница статистики объясняет
 * временной недоступностью истории, а не её отсутствием.
 */
export async function getSolvesForUser(
  userId: string,
  filter: SolveFilter = {},
  limit = 200
): Promise<SolveEntry[] | null> {
  try {
    const rows = await prisma.solve.findMany({
      where: solveWhere(userId, filter),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      select: { id: true, timeMs: true, isDNF: true, isPlusTwo: true, createdAt: true },
    });
    return toSolveResults(rows).reverse();
  } catch (error) {
    // База может быть недоступна. Пятисоткой не валим экран, но и не
    // притворяемся пустой историей: человек с записями получал приглашение
    // засечь первую сборку, пока параллельная сводка называла их число
    // (#185). Тот же приём, что у getSolveSummaryForUser: наружу — отметка
    // `null`, а решение о словах на экране остаётся за страницей.
    console.error("getSolvesForUser failed", error);
    return null;
  }
}

export interface SolveSummary {
  /** Все сборки пользователя под фильтром, а не только выборка getSolvesForUser. */
  total: number;
  /** Лучшее время с учётом +2; DNF, если сборки есть, но все DNF; null без сборок. */
  best: number | null;
}

/**
 * Сводка по всей истории, а не по выборке из двухсот последних: иначе лучшее
 * время забывалось бы, едва уйдя за край выборки (#123). Считает база — три
 * агрегата вместо выгрузки всех сборок.
 */
export async function getSolveSummaryForUser(
  userId: string,
  filter: SolveFilter = {}
): Promise<SolveSummary | null> {
  const where = solveWhere(userId, filter);
  try {
    // +2 меняет порядок, поэтому минимум берётся отдельно по чистым сборкам и
    // по сборкам со штрафом, а штраф прибавляется по правилу statistics.ts.
    const [total, clean, penalised] = await Promise.all([
      prisma.solve.count({ where }),
      prisma.solve.aggregate({
        where: { ...where, isDNF: false, isPlusTwo: false },
        _min: { timeMs: true },
      }),
      prisma.solve.aggregate({
        where: { ...where, isDNF: false, isPlusTwo: true },
        _min: { timeMs: true },
      }),
    ]);
    if (total === 0) return { total, best: null };

    const candidates = [
      clean._min.timeMs === null ? DNF : effectiveTime({ timeMs: clean._min.timeMs }),
      penalised._min.timeMs === null
        ? DNF
        : effectiveTime({ timeMs: penalised._min.timeMs, isPlusTwo: true }),
    ];
    return { total, best: Math.min(...candidates) };
  } catch (error) {
    // Как getSolvesForUser: без сводки статистика всё равно нужна.
    console.error("getSolveSummaryForUser failed", error);
    return null;
  }
}

/**
 * Уроки, по которым у пользователя есть сборки, — каждый один раз, в любом
 * порядке. Порядок и отсев уроков, которых нет в курсе, — забота
 * statsLessonOptions: здесь только то, что лежит в базе.
 *
 * `null` — база не ответила; пустой массив — уроков со сборками правда нет
 * (#185). Страница статистики различает эти состояния: сбой под запрошенным
 * уроком она показывает временной недоступностью, а не подменяет его
 * «всеми сборками».
 */
export async function getSolveLessonSlugsForUser(
  userId: string
): Promise<string[] | null> {
  try {
    // groupBy, а не findMany с distinct: distinct Prisma выполняет в памяти,
    // и в базу ушёл бы запрос всех размеченных сборок человека — с годами
    // тренировок это десятки тысяч строк ради пары названий. groupBy
    // превращается в GROUP BY и возвращает по строке на урок.
    const rows = await prisma.solve.groupBy({
      by: ["lessonSlug"],
      where: { trainingSession: { userId }, lessonSlug: { not: null } },
    });
    return rows.flatMap((row) => (row.lessonSlug === null ? [] : [row.lessonSlug]));
  } catch (error) {
    // Как getSolvesForUser и getSolveSummaryForUser: сбой не должен
    // притворяться «уроков нет», иначе страница под молчаливым согласием
    // человека покажет «все сборки» вместо запрошенного урока (#185).
    console.error("getSolveLessonSlugsForUser failed", error);
    return null;
  }
}
