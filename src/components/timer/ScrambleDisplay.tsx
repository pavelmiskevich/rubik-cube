"use client";

import { useEffect } from "react";
import { useScramble } from "./useScramble";
import Button from "@/components/ui/Button";

interface ScrambleDisplayProps {
  /** Notified with every scramble, so a timer can record the one being solved. */
  onChange?: (scramble: string) => void;
  /** Меняется — выдаётся новый скрамбл. */
  refreshToken?: number;
}

export default function ScrambleDisplay({
  onChange,
  refreshToken,
}: ScrambleDisplayProps) {
  // Скрамбл считает фоновый поток: ни при серверной отрисовке, ни в первый
  // рендер его нет — иначе клиент разошёлся бы с сервером, а при статической
  // отрисовке страницы один скрамбл замер бы для всех посетителей.
  const { scramble, failed, regenerate } = useScramble(refreshToken ?? 0);

  // Родителю отдаётся только настоящий скрамбл: ожидание и текст отказа —
  // оформление, а не положение, которое человек собирает.
  useEffect(() => {
    if (scramble) onChange?.(scramble);
  }, [scramble, onChange]);

  return (
    /* data-chrome: во время замера на экране не остаётся ничего, кроме цифр —
       скрамбл к этому моменту уже не нужен. */
    <div data-chrome className="mx-auto w-full max-w-2xl space-y-4 text-center">
      <div
        data-testid="scramble"
        aria-live="polite"
        aria-label="Скрамбл"
        /* Длинный скрамбл на узком экране должен переноситься, а не растягивать
           страницу. */
        className="break-words rounded-card border bg-surface-2 p-4 font-mono text-xl tracking-wider"
      >
        {failed ? "Скрамбл не получился — нажмите «Новый скрамбл»" : scramble || "Генерация..."}
      </div>
      {/*
        Мышь фокуса кнопке не отдаёт — как в LastSolveActions: клик по «Новый
        скрамбл» не должен потом отбирать пробел у таймера (#129). С клавиатуры
        (Tab) кнопка нажимается пробелом как обычно.
      */}
      <Button
        type="button"
        variant="secondary"
        onClick={regenerate}
        onMouseDown={(event) => event.preventDefault()}
        data-testid="new-scramble"
      >
        Новый скрамбл
      </Button>
    </div>
  );
}
