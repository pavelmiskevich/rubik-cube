/**
 * Слияние анонимного прогресса с прогрессом вошедшего пользователя.
 *
 * Аноним проходит уроки, и прогресс копится в localStorage. Когда он входит
 * или регистрируется, этот прогресс переезжает в базу и сливается с тем, что
 * уже лежит в аккаунте. Выбора «чей прогресс оставить» нет — правило одно,
 * предсказуемое и без диалога.
 *
 * Модуль не знает ни про базу, ни про браузер: правило — чистые функции, а
 * перенос получает хранилище и отправку аргументами. Поэтому всё здесь
 * проверяется тестами без базы и без браузера.
 */

import {
  COURSE_SHAPES,
  LOCAL_PROGRESS_KEY,
  mutateStoredProgress,
  parseStoredProgress,
  sanitizeProgressMap,
  type ProgressEntry,
  type ProgressKeyLock,
  type ProgressMap,
  type ProgressStorage,
} from "@/lib/lessonProgress";

/**
 * Правило по одному уроку: побеждает больший номер шага, а отметка о
 * завершении никогда не снимается.
 *
 * Обе половины — максимум, поэтому итог не зависит ни от того, какая запись
 * слева, ни от порядка, в котором сливаются несколько источников, а повторное
 * слияние с тем же ничего не меняет.
 */
export function mergeEntry(a: ProgressEntry, b: ProgressEntry): ProgressEntry {
  return {
    stepIndex: Math.max(a.stepIndex, b.stepIndex),
    completed: a.completed || b.completed,
  };
}

/**
 * Какие уроки переписать в базе после слияния локального прогресса с ней.
 *
 * Пишется слитая запись, и только там, где она отличается от записи в базе:
 * урок, где аккаунт уже впереди или вровень, не трогается вовсе.
 */
export function progressToWrite(local: ProgressMap, remote: ProgressMap): ProgressMap {
  const result: ProgressMap = {};
  for (const [slug, entry] of Object.entries(local)) {
    const stored = remote[slug];
    const merged = stored ? mergeEntry(entry, stored) : entry;
    if (
      !stored ||
      stored.stepIndex !== merged.stepIndex ||
      stored.completed !== merged.completed
    ) {
      result[slug] = merged;
    }
  }
  return result;
}

/** Ответ серверного действия слияния. `written` — сколько уроков переписано. */
export type MergeLessonProgressResult =
  | { success: true; written: number }
  | { success: false; error: string };

/** Та часть контракта localStorage, которая нужна переносу. */
export type LocalProgressStore = ProgressStorage & Pick<Storage, "removeItem">;

/**
 * Чем кончился перенос: локального прогресса не было; был, но аккаунт уже
 * впереди; слит и изменил базу; не удался.
 */
export type LocalMergeOutcome = "nothing-local" | "unchanged" | "merged" | "failed";

/**
 * Переносит прогресс анонима в аккаунт: читает localStorage, отправляет на
 * сервер и после успеха очищает отправленные записи, которые не изменились.
 * Записи, сделанные в другой вкладке во время запроса или перечитывания
 * очистки, остаются локально и ждут следующего переноса (#195, #208).
 *
 * Очистка идёт под взаимным исключением доступа к ключу (аргумент `lock`,
 * по умолчанию — Web Locks, см. `lessonProgress.ts`): шаг, записанный второй
 * вкладкой в самый момент `removeItem`/`setItem`, либо остаётся локально, либо
 * доезжает следующим переносом. Сетевой `send` под замок не берётся.
 *
 * Никогда не бросает: вход не должен падать из-за прогресса. Неудача пишется
 * в лог, а локальная копия остаётся до следующей попытки — повторное слияние
 * той же копии безвредно, правило идемпотентно.
 */
export async function mergeLocalProgress(
  storage: LocalProgressStore | null,
  send: (local: ProgressMap) => Promise<MergeLessonProgressResult>,
  lock?: ProgressKeyLock
): Promise<LocalMergeOutcome> {
  if (!storage) return "nothing-local";

  let snapshot: Record<string, unknown>;
  try {
    snapshot = parseStoredProgress(storage.getItem(LOCAL_PROGRESS_KEY));
  } catch {
    return "nothing-local";
  }
  const local = sanitizeProgressMap(snapshot, COURSE_SHAPES);
  if (Object.keys(local).length === 0) return "nothing-local";

  let result: MergeLessonProgressResult;
  try {
    result = await send(local);
  } catch (error) {
    console.warn("mergeLessonProgress failed", error);
    return "failed";
  }
  if (!result.success) {
    console.warn("mergeLessonProgress:", result.error);
    return "failed";
  }

  try {
    // #208: очистка перечитывает ключ внутри `mutateStoredProgress` и удаляет
    // или перезаписывает только записи, всё ещё равные отправленному снимку,
    // причём весь цикл чтения-проверки-записи идёт под замком ключа: шаг,
    // который вторая вкладка дописывает в момент `removeItem`/`setItem`, не
    // затирается — он либо остаётся локально, либо доезжает следующим
    // переносом. Если очистку постоянно опережают писатели вне замка, она
    // отступает — перенос уже подтверждён сервером.
    await mutateStoredProgress(
      storage,
      (current) => {
        let changed = false;
        for (const slug of Object.keys(local)) {
          // Сравниваем исходные записи: проверка курса могла прижать шаг к последнему.
          if (JSON.stringify(current[slug]) === JSON.stringify(snapshot[slug])) {
            delete current[slug];
            changed = true;
          }
        }
        return changed ? current : null;
      },
      false,
      lock
    );
  } catch (error) {
    console.warn("clearing local progress failed", error);
  }
  return result.written > 0 ? "merged" : "unchanged";
}
