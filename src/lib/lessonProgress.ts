/**
 * Прогресс по урокам: где человек остановился и прошёл ли урок до конца.
 *
 * Правило хранения: вошёл — база, не вошёл — localStorage. При входе
 * локальный прогресс сливается с базой и очищается — это `progressMerge.ts`.
 * Этот модуль не знает, куда пишется прогресс: он решает, что писать, и
 * проверяет то, что прочитано.
 * Поэтому он годится и клиенту, и серверному действию, и закрыт тестами без
 * браузера и базы.
 */

import { LESSONS } from "@/content/lessons";

export interface ProgressEntry {
  /** Номер открытого шага, с нуля. */
  stepIndex: number;
  /** Урок пройден до конца. Однажды поставленная отметка не снимается. */
  completed: boolean;
}

/** Прогресс по всем урокам, ключ — slug урока. */
export type ProgressMap = Record<string, ProgressEntry>;

/** Урок глазами прогресса: только slug и сколько в нём шагов. */
export interface LessonShape {
  slug: string;
  steps: number;
}

/** Курс глазами прогресса. */
export const COURSE_SHAPES: readonly LessonShape[] = LESSONS.map((lesson) => ({
  slug: lesson.slug,
  steps: lesson.steps.length,
}));

/** Версия в ключе — чтобы формат можно было сменить, не разбирая старый. */
export const LOCAL_PROGRESS_KEY = "rubik:lesson-progress:v1";

/**
 * Что записать после действия в уроке, или `null`, если записывать нечего.
 *
 * `null` не только экономит запросы: без него каждое открытие урока писало бы
 * нулевой шаг поверх сохранённого ещё до того, как сохранённый успел
 * прочитаться.
 */
export function nextProgress(
  prev: ProgressEntry | undefined,
  stepIndex: number,
  completed: boolean
): ProgressEntry | null {
  const next: ProgressEntry = {
    stepIndex,
    completed: Boolean(prev?.completed) || completed,
  };

  if (!prev) {
    return next.stepIndex === 0 && !next.completed ? null : next;
  }
  return prev.stepIndex === next.stepIndex && prev.completed === next.completed
    ? null
    : next;
}

// Чтение и перенос отметки из другой вкладки принимают одни и те же записи.
function isProgressEntry(value: unknown): value is ProgressEntry {
  if (typeof value !== "object" || value === null) return false;
  const { stepIndex, completed } = value as Record<string, unknown>;
  return typeof stepIndex === "number" && Number.isInteger(stepIndex) &&
    stepIndex >= 0 && typeof completed === "boolean";
}

/**
 * Запись, пришедшая извне, — из localStorage или от клиента в серверное
 * действие. Всё, что не похоже на прогресс, отбрасывается.
 *
 * Шаг за пределами урока прижимается к последнему, а не отбрасывается: урок
 * могли укоротить после того, как человек его прошёл, и терять отметку о
 * пройденном из-за этого незачем.
 */
export function sanitizeEntry(value: unknown, stepCount: number): ProgressEntry | null {
  if (stepCount <= 0 || !isProgressEntry(value)) return null;
  return { stepIndex: Math.min(value.stepIndex, stepCount - 1), completed: value.completed };
}

/** Читает объект целиком, включая записи других версий курса. */
export function parseStoredProgress(raw: string | null): Record<string, unknown> {
  if (!raw) return {};

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Повреждённое значение считается пустым.
  }
  return {};
}

/** Разбор сохранённой строки. Неизвестные уроки и битые записи выпадают молча. */
export function parseProgressMap(raw: string | null, lessons: readonly LessonShape[]): ProgressMap {
  return sanitizeProgressMap(parseStoredProgress(raw), lessons);
}

/**
 * Прогресс по курсу из чего угодно: из разобранного localStorage или из строк
 * базы. Остаются только уроки, которые есть в курсе, и только корректные записи.
 */
export function sanitizeProgressMap(value: unknown, lessons: readonly LessonShape[]): ProgressMap {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};

  const result: ProgressMap = {};
  for (const lesson of lessons) {
    const entry = sanitizeEntry((value as Record<string, unknown>)[lesson.slug], lesson.steps);
    if (entry) result[lesson.slug] = entry;
  }
  return result;
}

/** Та часть контракта localStorage, которая здесь нужна. */
export type ProgressStorage = Pick<Storage, "getItem" | "setItem">;

/*
  localStorage может не быть вовсе (сервер) или бросать на каждое обращение
  (приватный режим, запрет сайта на данные, переполненная квота). Курс от этого
  не должен ломаться — он просто перестаёт помнить.
*/

export function readLocalProgress(
  storage: Pick<Storage, "getItem"> | null,
  lessons: readonly LessonShape[]
): ProgressMap {
  if (!storage) return {};
  try {
    return parseProgressMap(storage.getItem(LOCAL_PROGRESS_KEY), lessons);
  } catch {
    return {};
  }
}

/**
 * Записывает прогресс одного урока, не трогая остальные. Чужие ключи в
 * сохранённом объекте переносятся как есть: их мог записать урок, которого в
 * этой сборке уже или ещё нет.
 *
 * Завершение при записи только ставится, как `updateOf` на сервере: у урока
 * может быть открыта вторая вкладка, которая помнит его без отметки, — её шаг
 * перезаписывает шаг, но не снимает однажды сохранённое завершение (#197).
 */
export function writeLocalProgress(
  storage: ProgressStorage | null,
  slug: string,
  entry: ProgressEntry
): void {
  if (!storage) return;
  try {
    const current = parseStoredProgress(storage.getItem(LOCAL_PROGRESS_KEY));
    const stored = current[slug];
    const everCompleted = isProgressEntry(stored) && stored.completed;
    storage.setItem(
      LOCAL_PROGRESS_KEY,
      JSON.stringify({ ...current, [slug]: { ...entry, completed: entry.completed || everCompleted } })
    );
  } catch (error) {
    console.warn("writeLocalProgress failed", error);
  }
}
