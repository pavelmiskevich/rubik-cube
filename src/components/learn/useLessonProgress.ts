"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveLessonProgress } from "@/actions/progress";
import {
  COURSE_SHAPES,
  nextProgress,
  readLocalProgress,
  writeLocalProgress,
  type ProgressEntry,
} from "@/lib/lessonProgress";

/** localStorage, если он есть и к нему пускают. Само обращение может бросить. */
export function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Сохранённый прогресс одного урока: для вошедшего — пришедший с сервера, для
 * анонима — из localStorage после монтирования (на сервере его нет, поэтому
 * первая отрисовка у анонима всегда «без прогресса»).
 *
 * Серверный прогресс берётся прямо из свойства, а не запоминается при
 * монтировании: после слияния анонимного прогресса страница обновляется, и
 * отметка должна показать уже слитое.
 *
 * `undefined` — ещё не прочитано, `null` — прочитано, прогресса нет.
 */
export function useSavedProgress(
  slug: string,
  signedIn: boolean,
  initial: ProgressEntry | null
): ProgressEntry | null | undefined {
  const [local, setLocal] = useState<ProgressEntry | null | undefined>(undefined);

  useEffect(() => {
    if (signedIn) return;
    const entry = readLocalProgress(browserStorage(), COURSE_SHAPES)[slug] ?? null;
    // Чтение внешнего хранилища после монтирования: на сервере его нет, и
    // прочитать его при первой отрисовке значило бы разойтись с разметкой.
    // Лишняя перерисовка тут одна, при открытии урока.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocal(entry);
  }, [slug, signedIn]);

  return signedIn ? initial : local;
}

interface Options {
  slug: string;
  /**
   * Вошёл — база, не вошёл — localStorage. Локальное сливается с базой при
   * входе (`LocalProgressMerge`), а не здесь.
   */
  signedIn: boolean;
  /** Прогресс из базы, прочитанный страницей. Для анонима не используется. */
  initial: ProgressEntry | null;
  /** Открытый шаг. */
  stepIndex: number;
  /** Урок пройден до конца прямо сейчас. */
  completed: boolean;
  /** Вернуть человека к шагу, на котором он остановился. Зовётся один раз. */
  onResume: (stepIndex: number) => void;
}

/**
 * Прогресс урока: при открытии возвращает к сохранённому шагу, дальше
 * запоминает каждый новый шаг и завершение.
 *
 * Что именно писать, решает `nextProgress` — он закрыт тестами. Здесь только
 * куда писать и когда.
 *
 * У вошедшего отказ записи не остаётся в консоли (#181): плеер показывает,
 * что прогресс до аккаунта не дошёл, и предлагает повторить ту же запись без
 * повторного прохождения. Отметка «Урок пройден» ставится по подтверждению
 * сервера — отказав, он не должен оставлять ощущения сохранённого. У гостя
 * записи лежат под рукой в localStorage, поэтому шаг и завершение у него
 * ставятся сразу; сбой сохранения курс переживает молча — работает и не
 * помнит.
 */
export function useLessonProgress({
  slug,
  signedIn,
  initial,
  stepIndex,
  completed,
  onResume,
}: Options): {
  /** «Урок пройден»: у вошедшего — только когда это подтвердил сервер. */
  completed: boolean;
  /** Последняя запись вошедшего не дошла до аккаунта. У гостя всегда `false`. */
  saveFailed: boolean;
  /** Запись в полёте: на это время повтор недоступен (#181). */
  saving: boolean;
  /** Отправить отказанную запись ещё раз: сама по себе она не повторится. */
  retrySave: () => void;
} {
  const saved = useSavedProgress(slug, signedIn, initial);
  /**
   * Последняя дошедшая запись: у вошедшего — подтверждённая сервером, у
   * гостя — записанная в localStorage. С ней сравнивается каждое новое
   * состояние; неотвеченная отправка здесь не оседает (#181).
   */
  const lastRef = useRef<ProgressEntry | null>(null);
  const [resumed, setResumed] = useState(false);
  const [everCompleted, setEverCompleted] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const onResumeRef = useRef(onResume);
  /**
   * Открытый сейчас шаг в том виде, каким эффект его записал бы. Запоздалый
   * ответ сверяется с ним, а не с улетевшей записью: человек мог вернуться
   * на подтверждённый шаг, пока запрос был в полёте (#181).
   */
  const selectionRef = useRef<ProgressEntry | null>(null);
  /** Тот же `send`, доступный из собственных ответов: ответившая запись могла
   * устареть, и следом уходит запись текущего шага (#181). */
  const sendRef = useRef<(entry: ProgressEntry) => void>(() => {});
  /**
   * Номер отправки: запоздалый ответ вытесненной не должен ничего менять —
   * сообщение говорит только о последнем событии.
   */
  const seqRef = useRef(0);
  /** Что послать повторно при отказе: сама по себе эта запись не уйдёт ещё раз. */
  const failedEntryRef = useRef<ProgressEntry | null>(null);
  /**
   * Завершение здесь достигнуто, дошло оно до аккаунта или нет (#181): с ним
   * переход после отказавшего завершения не теряет флаг, а «Сначала» снова
   * пропускает запись завершения — подтверждённого-то его в аккаунте нет.
   */
  const achievedCompletedRef = useRef(false);

  useEffect(() => {
    onResumeRef.current = onResume;
  });

  // Сохранённое прочитано — один раз возвращаем к нему. До этого ничего не
  // пишем: иначе открытие урока затёрло бы сохранённый шаг нулевым.
  useEffect(() => {
    if (saved === undefined || resumed) return;
    lastRef.current = saved;
    achievedCompletedRef.current = Boolean(saved?.completed);
    if (saved && saved.stepIndex > 0) onResumeRef.current(saved.stepIndex);
    // Один раз за жизнь урока и в одной пачке с переходом к шагу.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEverCompleted(Boolean(saved?.completed));
    setResumed(true);
  }, [saved, resumed]);

  /**
   * Отправка записи вошедшего. Успех снимает сообщение об отказе и ставит
   * отметку о завершении; отказ запоминает запись для повтора и поднимает
   * сообщение на экране. Запоздалый ответ вытесненной отправки не считается:
   * сообщение говорит только о последней попытке.
   */
  const send = useCallback(
    (entry: ProgressEntry) => {
      // Новая попытка делает прежний отказ неактуальным: повтор устаревшей
      // записи, ушедший поверх неотвеченного шага, откатил бы шаг в аккаунте
      // назад (#181). До ответа повтор недоступен — кнопка заблокирована
      // состоянием `saving`, а `retrySave` к тому же нечего слать.
      failedEntryRef.current = null;
      setSaving(true);
      const seq = ++seqRef.current;
      const handleFailure = (outcome: "refused" | "unknown") => {
        const selected = selectionRef.current ?? entry;
        // После явного отказа сохранённый ранее шаг по-прежнему актуален.
        // При потере ответа сервер мог записать другой шаг, поэтому оставляем повтор.
        const retry = outcome === "unknown"
          ? selected
          : nextProgress(lastRef.current ?? undefined, selected.stepIndex, selected.completed);
        failedEntryRef.current = retry;
        setSaveFailed(retry !== null);
      };
      saveLessonProgress(slug, entry.stepIndex, entry.completed)
        .then((result) => {
          if (seq !== seqRef.current) return;
          setSaving(false);
          if (result.success) {
            // Запись дошла до аккаунта — с этого момента она базовая.
            lastRef.current = entry;
            if (entry.completed) setEverCompleted(true);
            failedEntryRef.current = null;
            setSaveFailed(false);
            // Ответ мог дойти уже после возврата на подтверждённый шаг: сервер
            // сдвинулся на ушедший шаг, а открыт — прежний. Сохраняем текущий
            // выбор следом, иначе в аккаунте останется шаг, с которого ушли (#181).
            const sel = selectionRef.current;
            if (sel) {
              const follow = nextProgress(entry, sel.stepIndex, sel.completed);
              if (follow) sendRef.current(follow);
            }
          } else {
            console.warn("saveLessonProgress:", result.error);
            handleFailure("refused");
          }
        })
        .catch((error: unknown) => {
          if (seq !== seqRef.current) return;
          setSaving(false);
          console.warn("saveLessonProgress failed", error);
          handleFailure("unknown");
        });
    },
    [slug]
  );

  // Тот же `send` в ref: ответ ушедшей записи зовёт его следом, когда
  // сервер сдвинулся, а открыт другой шаг (#181).
  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const retrySave = useCallback(() => {
    // Первая же попытка снимает запись с ref, так что серия кликов во время
    // запроса отправит не больше одного запроса (#181).
    const entry = failedEntryRef.current;
    if (entry) send(entry);
  }, [send]);

  useEffect(() => {
    if (!resumed) return;
    // Достигнутое завершение подмешивается к каждому новому состоянию: даже
    // когда запись о нём не дошла, переход на другой шаг не сотрёт флаг.
    if (completed) achievedCompletedRef.current = true;
    const sel: ProgressEntry = {
      stepIndex,
      completed: achievedCompletedRef.current || completed,
    };
    selectionRef.current = sel;
    const next = nextProgress(lastRef.current ?? undefined, sel.stepIndex, sel.completed);
    if (!next) {
      // Возврат к подтверждённому шагу: повтор, оставленный с ушедшего шага,
      // не переживёт возврат — он откатил бы шаг в аккаунте назад, а шлёт
      // его эффект новой отправки, до которых здесь дело не доходит (#181).
      const failed = failedEntryRef.current;
      if (failed && (failed.stepIndex !== sel.stepIndex || failed.completed !== sel.completed)) {
        failedEntryRef.current = null;
        setSaveFailed(false);
      }
      return;
    }

    if (!signedIn) {
      // Гостю запись лежит под рукой — она дошла сразу, как записалась.
      lastRef.current = next;
      setEverCompleted(next.completed);
      writeLocalProgress(browserStorage(), slug, next);
      return;
    }
    // У вошедшего отметку и сообщение ждёт ответ сервера (#181): отказ,
    // показанный заранее, отправил бы человека прочь с несохранённым уроком.
    send(next);
  }, [resumed, stepIndex, completed, signedIn, slug, send]);

  return { completed: everCompleted, saveFailed, saving, retrySave };
}
