"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ScrambleRequest, ScrambleResponse } from "./scramble";
import { createScrambleWorker } from "./scrambleWorker";

/*
  Скрамблы экрана считает фоновый поток. Первый запуск строит таблицы поиска
  треть секунды подряд, и каждый следующий запрос — это ещё и поиск решения;
  в основном потоке вкладка замирала бы прямо под руками человека. Синхронного
  откатного пути нет намеренно: он означал бы решатель в основном бандле
  `/timer` — то, чего правило из `../solve/shortSolution.ts` не допускает.

  «Новый скрамбл» — всегда рабочая попытка (спека #130, §2): если живого
  потока нет (не пережил загрузку, умер, браузер без Worker), клик пытается
  поднять новый. Не поднялся — отказ рисует `ScrambleDisplay`, но кнопка не
  превращается в бесполезную до перезагрузки страницы.

  Ответов в полёте может быть несколько — «Новый скрамбл» жмут и во время
  расчёта. Ключа положения у скрамбла нет, поэтому порядок держится на номере
  запроса: экран принимает только ответ последнего из них. Номера монотонны
  и после пересоздания потока — запоздавший ответ прежнего потока старше по
  номеру и отбрасывается.
*/

export interface ScrambleState {
  /** Пусто, пока первый скрамбл не пришёл (или потоки не отказывают). */
  scramble: string;
  /** Последний запрос не удался; прежний скрамбл при этом сохраняется. */
  failed: boolean;
  regenerate: () => void;
}

export function useScramble(refreshToken: number): ScrambleState {
  /** Живой поток; null — поднять заново при следующей попытке. */
  const workerRef = useRef<Worker | null>(null);
  /** Номера запросов через все потоки одного монтирования: ответ не путается. */
  const lastIdRef = useRef(0);
  const [result, setResult] = useState<{ scramble: string; failed: boolean }>({
    scramble: "",
    failed: false,
  });

  const regenerate = useCallback(() => {
    // «Новый скрамбл» = попытка: нет живого потока — пробуем поднять.
    if (workerRef.current === null) {
      let worker: Worker;
      try {
        worker = createScrambleWorker();
      } catch {
        // Браузер без Worker: отказ вместо вечной «Генерации...». Каскада
        // нет: не чаще одного вызова за попытку, а повторные попытки лишь
        // подтверждают отказ.
        setResult((current) => ({ ...current, failed: true }));
        return;
      }
      worker.onmessage = (event: MessageEvent<ScrambleResponse>) => {
        const response = event.data;
        if (response.id !== lastIdRef.current) return; // устаревший запрос — ответ не нужен
        if (response.kind === "done") {
          setResult({ scramble: response.notation, failed: false });
        } else {
          setResult((previous) => ({ ...previous, failed: true }));
        }
      };
      const failWorker = () => {
        // Поток не загрузился, умер или прислал нечитаемое сообщение:
        // отказ на экран, поток выбрасываем — следующий клик поднимет новый.
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        setResult((previous) => ({ ...previous, failed: true }));
      };
      worker.onerror = failWorker;
      worker.onmessageerror = failWorker;
      workerRef.current = worker;
    }
    lastIdRef.current += 1;
    const request: ScrambleRequest = { id: lastIdRef.current };
    workerRef.current.postMessage(request);
  }, []);

  useEffect(() => {
    // Первая попытка при монтировании: отказ (нет Worker) обязан показать
    // текст сразу, каскада нет — не чаще одного отказа за попытку.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    regenerate();
    return () => {
      const worker = workerRef.current;
      workerRef.current = null;
      worker?.terminate();
    };
  }, [regenerate]);

  // Смена токена (старт новой сборки) — новый скрамбл; первый рендер не в счёт.
  const lastRefresh = useRef(refreshToken);
  useEffect(() => {
    if (lastRefresh.current !== refreshToken) {
      lastRefresh.current = refreshToken;
      regenerate();
    }
  }, [refreshToken, regenerate]);

  return { ...result, regenerate };
}
