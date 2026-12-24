"use client";

import { Component, type ReactNode } from "react";

/*
  Без WebGL куб жить не может: three.js бросает прямо при создании
  рендерера, а R3F v9 пересобирает ошибку в рендер и отправляет её
  наружу — к ближайшей границе. Без границы человек получает страницу
  ошибки вместо урока, хотя текст, шаги и кнопки работают и без куба.

  Заглушка здесь та же картинка, что встречает куб до загрузки чанка в
  CubeHero и LessonCube: сетка из девяти плиток. Подпись — не aria-
  украшение: человеку за экраном надо сказать, почему вместо куба
  картинка, но не обрывать чтение урока.
*/

interface BoundaryState {
  failed: boolean;
}

export default class CubeBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div
          data-testid="cube-unavailable"
          className="grid h-full w-full place-items-center rounded-card border bg-surface-2"
        >
          <div className="flex flex-col items-center gap-3 px-4 text-center">
            <div className="grid rotate-12 grid-cols-3 gap-1.5" aria-hidden>
              {Array.from({ length: 9 }).map((_, index) => (
                <span key={index} className="h-8 w-8 rounded-[4px] border bg-surface" />
              ))}
            </div>
            <p className="text-sm text-muted">3D-куб недоступен в этом браузере</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
