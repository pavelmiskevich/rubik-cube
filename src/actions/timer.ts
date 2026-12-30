"use server";

import { auth } from "@/auth";
import { PENALTY_FLAGS, isSolvePenalty, type SolvePenalty } from "@/lib/penalty";
import { prisma } from "@/lib/prisma";
import { solveLessonSlug } from "@/lib/practiceLesson";
import { rateLimit, rateLimitAll } from "@/lib/rate-limit";
import {
  SOLVE_BURST,
  SOLVE_EDIT,
  SOLVE_HOURLY,
  maxSolvesPerUser,
  tooFrequent,
} from "@/lib/saveLimits";
import { recordedTimeMs } from "@/lib/statistics";

const DEFAULT_SESSION_NAME = "Main 3x3";

/** A solve longer than an hour is a forgotten running timer, not a result. */
const MAX_SOLVE_MS = 60 * 60 * 1000;
const MAX_SCRAMBLE_LENGTH = 256;

/** id — чтобы только что записанную сборку можно было поправить или удалить. */
export type SaveSolveResult = { success: true; id: string } | { success: false; error: string };

export type SolveEditResult = { success: true } | { success: false; error: string };

/** Идентификаторы — uuid v7, 36 знаков; запас на случай смены формата. */
const MAX_SOLVE_ID_LENGTH = 64;

/**
 * Сохраняет сборку вошедшего человека.
 *
 * `lessonSlug` — урок, с которого открыт таймер (`/timer?lesson=`). Адрес
 * пишет кто угодно, поэтому урок проверяется тем же правилом, по которому
 * таймер показывает «Сейчас тренируете»: незнакомый или нетренируемый урок —
 * свободная сборка, а не отказ. Потерять замер из-за подложенного адреса хуже,
 * чем записать его без отметки.
 */
export async function saveSolve(
  timeMs: number,
  scramble: string = "",
  lessonSlug?: string
): Promise<SaveSolveResult> {
  // A server action is a public endpoint. Without this check anyone could POST
  // solves, and the previous placeholder went further and created a user row
  // to hang them off.
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return { success: false, error: "Войдите, чтобы сохранять результаты" };
  }

  // Конечность, тип и потолок — по исходному значению: операции округления и
  // усечения падают на BigInt, а доля миллисекунды сверх часового потолка
  // не должна проходить проверку (#223).
  if (typeof timeMs !== "number" || !Number.isFinite(timeMs) || timeMs <= 0 || timeMs > MAX_SOLVE_MS) {
    return { success: false, error: "Некорректное время сборки" };
  }

  // WCA 9f1/9f2: в базу ложится записанный результат — усечённый до точности.
  // Короче сотой — случайное касание, а не результат (#179, #223).
  const recorded = recordedTimeMs(timeMs);
  if (recorded <= 0 || recorded > MAX_SOLVE_MS) {
    return { success: false, error: "Некорректное время сборки" };
  }

  // Скрамбл — строка: число или массив рухнут ниже на `scramble.slice`,
  // и ответ был бы общий «Не удалось сохранить» (#142). Проверка стоит рядом
  // с проверкой времени — до лимитов частоты и до базы: мусорный вызов не
  // должен тратить ни то, ни другое.
  if (typeof scramble !== "string") {
    return { success: false, error: "Некорректный скрамбл" };
  }

  // Лимиты частоты — по пользователю (#126): без них вошедший человек
  // циклом записал бы миллионы строк в базу на общем сервере.
  // Оба окна проверяются и тратятся одним помощником: отказ одного окна
  // не тратит квоту другого, а отказ возвращает максимальный остаток (#223).
  const verdict = rateLimitAll([
    { key: `solve:burst:${userId}`, ...SOLVE_BURST },
    { key: `solve:hour:${userId}`, ...SOLVE_HOURLY },
  ]);
  if (!verdict.allowed) return { success: false, error: tooFrequent(verdict.retryAfterMs) };

  let id: string;
  try {
    // The default session is keyed by the user id so it can be upserted.
    // Looking it up and creating it when missing would let two solves that
    // finish together open two sessions and split the user's history.
    // Additional named sessions get their own generated ids.
    await prisma.trainingSession.upsert({
      where: { id: userId },
      update: {},
      create: { id: userId, userId, name: DEFAULT_SESSION_NAME },
    });

    ({ id } = await prisma.solve.create({
      data: {
        timeMs: recorded,
        scramble: scramble.slice(0, MAX_SCRAMBLE_LENGTH),
        trainingSessionId: userId,
        lessonSlug: solveLessonSlug(lessonSlug),
      },
      select: { id: true },
    }));
  } catch (error) {
    console.error("saveSolve failed", error);
    return { success: false, error: "Не удалось сохранить результат" };
  }

  await trimOldSolves(userId);
  return { success: true, id };
}

/**
 * Общая часть правки сборки: вход, разумный идентификатор, лимит частоты.
 * Возвращает пользователя или готовый отказ.
 */
async function editableBy(
  solveId: unknown
): Promise<{ userId: string } | { success: false; error: string }> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { success: false, error: "Войдите, чтобы менять результаты" };

  if (typeof solveId !== "string" || solveId.length === 0 || solveId.length > MAX_SOLVE_ID_LENGTH) {
    return { success: false, error: "Сборка не найдена" };
  }

  const verdict = rateLimit(`solve:edit:${userId}`, SOLVE_EDIT);
  if (!verdict.allowed) return { success: false, error: tooFrequent(verdict.retryAfterMs) };
  return { userId };
}

/**
 * Ставит или снимает штраф своей сборки (#122). Владелец проверяется в самом
 * запросе — `where` по пользователю из сессии: чужую сборку запрос просто не
 * найдёт, и отдельного чтения с гонкой между ним и записью нет. Оба флага
 * пишутся всегда, поэтому +2 и DNF вместе не встанут.
 */
export async function setSolvePenalty(
  solveId: string,
  penalty: SolvePenalty
): Promise<SolveEditResult> {
  const access = await editableBy(solveId);
  if (!("userId" in access)) return access;
  if (!isSolvePenalty(penalty)) {
    return { success: false, error: "Неизвестный штраф" };
  }

  try {
    const { count } = await prisma.solve.updateMany({
      where: { id: solveId, trainingSession: { userId: access.userId } },
      data: PENALTY_FLAGS[penalty],
    });
    return count === 0 ? { success: false, error: "Сборка не найдена" } : { success: true };
  } catch (error) {
    console.error("setSolvePenalty failed", error);
    return { success: false, error: "Не удалось изменить сборку" };
  }
}

/** Удаляет свою сборку (#122) — случайный замер, двойное касание. */
export async function deleteSolve(solveId: string): Promise<SolveEditResult> {
  const access = await editableBy(solveId);
  if (!("userId" in access)) return access;

  try {
    const { count } = await prisma.solve.deleteMany({
      where: { id: solveId, trainingSession: { userId: access.userId } },
    });
    return count === 0 ? { success: false, error: "Сборка не найдена" } : { success: true };
  } catch (error) {
    console.error("deleteSolve failed", error);
    return { success: false, error: "Не удалось удалить сборку" };
  }
}

/**
 * Потолок сборок одного человека (#126) — предохранитель общего диска:
 * счётчики лимитов частоты сбрасываются при перезапуске, потолок — нет.
 * Сверх него вытесняются самые старые сборки (решение владельца); значение —
 * `MAX_SOLVES_PER_USER`, по умолчанию 1000. Сбой здесь записанную сборку не
 * отменяет: лишние строки уйдут при следующем сохранении.
 */
async function trimOldSolves(userId: string): Promise<void> {
  try {
    const stale = await prisma.solve.findMany({
      where: { trainingSession: { userId } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: maxSolvesPerUser(),
      select: { id: true },
    });
    if (stale.length === 0) return;
    await prisma.solve.deleteMany({ where: { id: { in: stale.map((solve) => solve.id) } } });
  } catch (error) {
    console.error("trimOldSolves failed", error);
  }
}
