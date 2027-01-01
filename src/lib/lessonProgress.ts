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

/**
 * Взаимное исключение доступа к ключу прогресса: выполняет `section` одну, не
 * пуская в этот момент другие секции под тем же замком. Принимается аргументом
 * там, где его нужно передать (тесты — обещательная очередь); остальным
 * хватает значения по умолчанию из `withKeyLock`.
 */
export type ProgressKeyLock = <T>(section: () => T) => Promise<T>;

/*
  Критическая секция закрывается по порядку: инжектированный координатор,
  затем `navigator.locks` — Web Locks API, который работает между вкладками
  одного происхождения: очистка при входе в одной вкладке не разминется с
  записью урока в другой (#208). Фолбэк, когда нет ни того ни другого (сервер,
  jsdom, старые браузеры), — выполнить секцию сразу: прежнее поведение без
  падений, но и без сериализации между вкладками.

  Замок держится только на чтении-изменении-записи. Сетевой запрос наружу
  под замком не ведут: ждать сервер, блокируя ключ во всех вкладках, — значит
  задержать уроки там, где никто ничего не переносит.
*/
function withKeyLock<T>(lock: ProgressKeyLock | undefined, section: () => T): Promise<T> {
  if (lock) return lock(section);
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks) {
    // Колбэк замка не должен бросать: в спецификации Web Locks брошенное
    // освобождает замок, но некоторые реализации (узел Node 24 это
    // воспроизводит) при синхронном броске удерживают замок навсегда.
    // Поэтому секция выполняется с перехватом, замок закрывается всегда,
    // а ошибка секции долетает до вызывающего уже после освобождения.
    return locks
      .request(LOCAL_PROGRESS_KEY, () => {
        try {
          return { value: section() };
        } catch (error) {
          return { error };
        }
      })
      .then((outcome: { value?: T; error?: unknown }) => {
        if (outcome && "error" in outcome) throw outcome.error;
        return outcome.value as T;
      });
  }
  return new Promise<T>((resolve) => resolve(section()));
}

/**
 * localStorage не знает операции «запиши, если ключ никто не менял», а один и
 * тот же объект правят из двух окон: запись урока и очистка после переноса
 * (#208). Поэтому каждая правка идёт под взаимным исключением доступа к ключу
 * (`withKeyLock`), а внутри — циклом: прочитать → вычислить → проверить, что
 * строку не заменили → записать; заменили — пересчитать на свежем значении.
 * Проверка и пересчёт остаются для писателей вне исключения (вкладки старой
 * сборки, пути без замка): между их чтением и записью их могут опередить.
 * `update` может вызываться несколько раз и обязана быть чистой: она получает
 * содержимое и возвращает новое, либо `null`, когда менять нечего.
 *
 * После третьей попытки цикл сдаётся, и `forceLast` решает, что делать:
 * уроку — дописать шаг всё равно (последний победил, как и раньше: шаг терять
 * нельзя), очистке — отступить (перенос уже подтверждён сервером, копия подождёт
 * следующего входа). Под замком форсированная запись не опасна для вкладок,
 * которые замок соблюдают: пока секция открыта, ни одна другая очистка или
 * запись к ключу не пускается, и `forceLast` рискует перезаписать только
 * писателя вне исключения. Без замка (фолбэк) зазор между проверкой и записью
 * сохраняется — это прежнее поведение на старых поверхностях.
 *
 * Пустой результат снимает ключ целиком, если у хранилища есть `removeItem`
 * (у записи урока его и не бывает: запись всегда что-то добавляет).
 */
export function mutateStoredProgress(
  storage: (ProgressStorage & Partial<Pick<Storage, "removeItem">>) | null,
  update: (current: Record<string, unknown>) => Record<string, unknown> | null,
  forceLast = false,
  lock?: ProgressKeyLock
): Promise<void> {
  if (!storage) return Promise.resolve();
  return withKeyLock(lock, () => {
    const attempts = 3;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const raw = storage.getItem(LOCAL_PROGRESS_KEY);
      const next = update(parseStoredProgress(raw));
      if (next === null) return;
      if (
        (attempt === attempts - 1 && forceLast) ||
        storage.getItem(LOCAL_PROGRESS_KEY) === raw
      ) {
        if (Object.keys(next).length === 0 && storage.removeItem) {
          storage.removeItem(LOCAL_PROGRESS_KEY);
        } else {
          storage.setItem(LOCAL_PROGRESS_KEY, JSON.stringify(next));
        }
        return;
      }
      // Иначе — вторая вкладка записала между чтениями; пересчитываем заново.
    }
    // Пусто после всех попыток: нас постоянно опережали, копия ждёт спокойного момента.
  });
}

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
 *
 * Шаг дописывается к свежему значению под взаимным исключением доступа к
 * ключу: очистка переноса и запись урока ждут друг друга, и ни одна из них не
 * удалит и не перезапишет запись другой (#208). Возвращает обещание завершённой
 * записи: вызывающим из `useEffect` можно её не ждать.
 */
export async function writeLocalProgress(
  storage: ProgressStorage | null,
  slug: string,
  entry: ProgressEntry,
  lock?: ProgressKeyLock
): Promise<void> {
  if (!storage) return;
  try {
    await mutateStoredProgress(
      storage,
      (current) => {
        const stored = current[slug];
        const everCompleted = isProgressEntry(stored) && stored.completed;
        const merged = { ...entry, completed: entry.completed || everCompleted };
        if (JSON.stringify(stored) === JSON.stringify(merged)) return null;
        return { ...current, [slug]: merged };
      },
      true,
      lock
    );
  } catch (error) {
    console.warn("writeLocalProgress failed", error);
  }
}
