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
  /** Отправить отказанную запись ещё раз: сама по себе она не повторится. */
  retrySave: () => void;
} {
  const saved = useSavedProgress(slug, signedIn, initial);
  /** Последнее записанное — с ним сравнивается каждое новое состояние. */
  const lastRef = useRef<ProgressEntry | null>(null);
  const [resumed, setResumed] = useState(false);
  const [everCompleted, setEverCompleted] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const onResumeRef = useRef(onResume);
  /**
   * Номер отправки: запоздалый ответ вытесненной не должен ничего менять —
   * сообщение говорит только о последнем событии.
   */
  const seqRef = useRef(0);
  /** Что послать повторно при отказе: сама по себе эта запись не уйдёт ещё раз. */
  const failedEntryRef = useRef<ProgressEntry | null>(null);

  useEffect(() => {
    onResumeRef.current = onResume;
  });

  // Сохранённое прочитано — один раз возвращаем к нему. До этого ничего не
  // пишем: иначе открытие урока затёрло бы сохранённый шаг нулевым.
  useEffect(() => {
    if (saved === undefined || resumed) return;
    lastRef.current = saved;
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
      const seq = ++seqRef.current;
      saveLessonProgress(slug, entry.stepIndex, entry.completed)
        .then((result) => {
          if (seq !== seqRef.current) return;
          if (result.success) {
            if (entry.completed) setEverCompleted(true);
            failedEntryRef.current = null;
            setSaveFailed(false);
          } else {
            console.warn("saveLessonProgress:", result.error);
            failedEntryRef.current = entry;
            setSaveFailed(true);
          }
        })
        .catch((error: unknown) => {
          if (seq !== seqRef.current) return;
          console.warn("saveLessonProgress failed", error);
          failedEntryRef.current = entry;
          setSaveFailed(true);
        });
    },
    [slug]
  );

  const retrySave = useCallback(() => {
    if (failedEntryRef.current) send(failedEntryRef.current);
  }, [send]);

  useEffect(() => {
    if (!resumed) return;
    const next = nextProgress(lastRef.current ?? undefined, stepIndex, completed);
    if (!next) return;

    lastRef.current = next;

    if (!signedIn) {
      setEverCompleted(next.completed);
      writeLocalProgress(browserStorage(), slug, next);
      return;
    }
    // У вошедшего отметку и сообщение ждёт ответ сервера (#181): отказ,
    // показанный заранее, отправил бы человека прочь с несохранённым уроком.
    send(next);
  }, [resumed, stepIndex, completed, signedIn, slug, send]);

  return { completed: everCompleted, saveFailed, retrySave };
}
