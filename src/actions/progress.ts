"use server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getLesson } from "@/content/lessons";
import {
  COURSE_SHAPES,
  sanitizeEntry,
  sanitizeProgressMap,
  type ProgressEntry,
  type ProgressMap,
} from "@/lib/lessonProgress";
import { progressToWrite, type MergeLessonProgressResult } from "@/lib/progressMerge";
import { rateLimit } from "@/lib/rate-limit";
import { PROGRESS_MERGE, PROGRESS_SAVE, tooFrequent } from "@/lib/saveLimits";

export type SaveLessonProgressResult =
  | { success: true }
  | { success: false; error: string };

/**
 * Запоминает, где вошедший человек остановился в уроке.
 *
 * Устроено по образцу saveSolve: серверное действие — публичная точка входа,
 * поэтому сначала сессия, потом проверка аргументов, и только потом база.
 * Идентификатор пользователя берётся из сессии и никогда из аргументов: писать
 * чужой прогресс нечем.
 */
export async function saveLessonProgress(
  lessonSlug: string,
  stepIndex: number,
  completed: boolean
): Promise<SaveLessonProgressResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return { success: false, error: "Войдите, чтобы сохранять прогресс" };
  }

  // Строк здесь не прибавляется — одна на урок, — но каждый вызов идёт в базу
  // на общем сервере (#126). Лимит по пользователю, щедрый: пишется каждый шаг.
  const verdict = rateLimit(`progress:save:${userId}`, PROGRESS_SAVE);
  if (!verdict.allowed) return { success: false, error: tooFrequent(verdict.retryAfterMs) };

  const lesson = typeof lessonSlug === "string" ? getLesson(lessonSlug) : undefined;
  if (!lesson) {
    return { success: false, error: "Нет такого урока" };
  }

  const entry = sanitizeEntry({ stepIndex, completed }, lesson.steps.length);
  if (!entry) {
    return { success: false, error: "Некорректный прогресс" };
  }

  try {
    // Уникальность по паре «пользователь + урок» делает upsert единственной
    // строкой на урок: повторное прохождение обновляет её, а не плодит новые,
    // и две вкладки, сохраняющие одновременно, не разводят историю надвое.
    // Отметка о завершении в update только ставится: вернуться к первому шагу
    // пройденного урока не значит его «разпройти».
    await prisma.lessonProgress.upsert({
      where: { userId_lessonSlug: { userId, lessonSlug: lesson.slug } },
      create: { userId, lessonSlug: lesson.slug, ...entry },
      update: updateOf(entry),
    });
    return { success: true };
  } catch (error) {
    console.error("saveLessonProgress failed", error);
    return { success: false, error: "Не удалось сохранить прогресс" };
  }
}

/**
 * Поля для update существующей строки. Отметка о завершении в update только
 * ставится: поля completed со значением false здесь не бывает, поэтому ни
 * повторный проход, ни слияние, ни их гонка между собой не снимут её.
 */
function updateOf(entry: ProgressEntry): { stepIndex: number; completed?: true } {
  return entry.completed
    ? { stepIndex: entry.stepIndex, completed: true }
    : { stepIndex: entry.stepIndex };
}

/**
 * Сливает прогресс, накопленный анонимом в localStorage, с прогрессом
 * вошедшего пользователя. Зовётся клиентом сразу после входа или регистрации;
 * правило слияния — `mergeEntry` в `src/lib/progressMerge.ts`.
 *
 * Как saveLessonProgress: сессия первым делом, аргумент — чужие данные и
 * проверяется целиком, ошибка базы — размеченный ответ и запись в лог, а не
 * исключение. Клиент по неудаче сохраняет локальную копию до следующего входа,
 * так что упавшее слияние стоит лишь повторной попытки, а вход не роняет.
 */
export async function mergeLessonProgress(local: unknown): Promise<MergeLessonProgressResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return { success: false, error: "Войдите, чтобы сохранять прогресс" };
  }

  // Слияние — раз при входе; отказ клиент переживает: локальная копия ждёт
  // следующего входа (#126).
  const verdict = rateLimit(`progress:merge:${userId}`, PROGRESS_MERGE);
  if (!verdict.allowed) return { success: false, error: tooFrequent(verdict.retryAfterMs) };

  // Неизвестные уроки и битые записи выпадают, шаг прижимается к уроку:
  // больше, чем по строке на урок курса, отсюда не написать.
  const incoming = sanitizeProgressMap(local, COURSE_SHAPES);

  try {
    return { success: true, written: await mergeIntoAccount(userId, incoming) };
  } catch (error) {
    console.error("mergeLessonProgress failed", error);
    return { success: false, error: "Не удалось перенести прогресс" };
  }
}

// Если другая вкладка успела изменить строку (P2034) или создать её (P2002),
// пересчитываем слияние по новому снимку целиком (#206). Повтор одной записи
// по старому снимку мог бы вернуть пользователя на предыдущий шаг.
const MAX_MERGE_ATTEMPTS = 3;

async function mergeIntoAccount(userId: string, incoming: ProgressMap): Promise<number> {
  const slugs = Object.keys(incoming);
  if (slugs.length === 0) return 0;

  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const rows = await tx.lessonProgress.findMany({
          where: { userId, lessonSlug: { in: slugs } },
          select: { lessonSlug: true, stepIndex: true, completed: true },
        });
        const stored = sanitizeProgressMap(
          Object.fromEntries(rows.map((row) => [row.lessonSlug, row])),
          COURSE_SHAPES
        );

        const writes = Object.entries(progressToWrite(incoming, stored));
        for (const [lessonSlug, entry] of writes) {
          await tx.lessonProgress.upsert({
            where: { userId_lessonSlug: { userId, lessonSlug } },
            create: { userId, lessonSlug, ...entry },
            update: updateOf(entry),
          });
        }
        return writes.length;
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      const conflict =
        typeof error === "object" && error !== null && "code" in error &&
        (error.code === "P2034" || error.code === "P2002");
      if (!conflict || attempt >= MAX_MERGE_ATTEMPTS) throw error;
    }
  }
}
