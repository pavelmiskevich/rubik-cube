"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ScrambleRequest, ScrambleResponse } from "./scramble";

/*
  Скрамблы экрана считает фоновый поток. Первый запуск строит таблицы поиска
  треть секунды подряд, и каждый следующий запрос — это ещё и поиск решения;
  в основном потоке вкладка замирала бы прямо под руками человека. Синхронного
  откатного пути нет намеренно: он означал бы решатель в основном бандле
  `/timer` — то, чего правило из `../solve/shortSolution.ts` не допускает.
  Браузер без поддержки потоков получает `failed`: текст отказа и рабочую
  кнопку рисует `ScrambleDisplay`.

  Ответов в полёте может быть несколько — «Новый скрамбл» жмут и во время
  расчёта. Ключа положения у скрамбла нет, поэтому порядок держится на номере
  запроса: экран принимает только ответ последнего из них.
*/

interface Channel {
  worker: Worker;
  /** Номер последнего запроса: ответы на прежние отбрасываются. */
  lastId: number;
}

export interface ScrambleState {
  /** Пусто, пока первый скрамбл не пришёл (или поток не сдохнет). */
  scramble: string;
  /** Последний запрос не удался; прежний скрамбл при этом сохраняется. */
  failed: boolean;
  regenerate: () => void;
}

export function useScramble(refreshToken: number): ScrambleState {
  const channel = useRef<Channel | null>(null);
  const [result, setResult] = useState<{ scramble: string; failed: boolean }>({
    scramble: "",
    failed: false,
  });

  const regenerate = useCallback(() => {
    const current = channel.current;
    if (current === null) return; // потока нет — отказ уже выставлен при создании
    current.lastId += 1;
    const request: ScrambleRequest = { id: current.lastId };
    current.worker.postMessage(request);
  }, []);

  useEffect(() => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./scramble.worker.ts", import.meta.url));
    } catch {
      // Браузер без Worker: отказ вместо вечной «Генерации...». Другого места
      // для «внешняя система отсутствует» нет, а каскада нет: не чаще одного
      // вызова за монтирование.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResult((current) => ({ ...current, failed: true }));
      return;
    }
    const current: Channel = { worker, lastId: 0 };
    channel.current = current;
    worker.onmessage = (event: MessageEvent<ScrambleResponse>) => {
      const response = event.data;
      if (response.id !== current.lastId) return; // устаревший запрос — ответ не нужен
      if (response.kind === "done") {
        setResult({ scramble: response.notation, failed: false });
      } else {
        setResult((previous) => ({ ...previous, failed: true }));
      }
    };
    worker.onerror = () => {
      // Поток не загрузился или умер — тот же отказ, что у ответа failed.
      setResult((previous) => ({ ...previous, failed: true }));
    };
    regenerate();
    return () => {
      channel.current = null;
      worker.terminate();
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
