/**
 * @jest-environment jsdom
 */

/*
   Отмена пересъёмки (#224). Если после «Переснять грань» человек нажимает
   «Остановить камеру», камера обязана отпустить грань: после съёмки всех
   шести граней иначе пропадает кнопка «Снять заново» — новую съёмку нельзя
   начать с нуля, а при отмене в середине съёмки камера остаётся запертой на
   раздумавшейся грани вместо следующей неснятой.

   Устройства и кадра нет в jsdom: тест держит в руках момент выдачи потока
   и цвета, которые камера показывает под сеткой.
*/

import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Sticker } from "@/lib/cube/facelets";
import CameraCapture from "./CameraCapture";
import { CAPTURE_ORDER } from "./capturePlan";
import type { Rgb } from "./recognition";

/** Поддельный поток: хук использует только дорожки и подписку на ended. */
function fakeStream(): MediaStream {
  const track = { stop: jest.fn(), addEventListener: jest.fn() };
  return {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
}

/** getUserMedia, выдачу которого тест откладывает и контролирует. */
function controllableDevice() {
  const granted: Array<(stream: MediaStream) => void> = [];
  const getUserMedia = jest.fn(
    () =>
      new Promise<MediaStream>((resolve) => {
        granted.push(resolve);
      })
  );
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia },
    configurable: true,
  });
  return { getUserMedia, grant: (index = 0) => granted[index] };
}

/** Цвета граней в кадре: шесть оттенков, далеких друг от друга в Lab. */
const FACE_COLOUR: Readonly<Record<Sticker, Rgb>> = {
  F: [40, 170, 70],
  R: [210, 45, 40],
  B: [45, 70, 215],
  L: [250, 145, 25],
  U: [245, 245, 245],
  D: [240, 215, 35],
};

/** Цвета, которые кадр отдаёт под сеткой прямо сейчас. */
let currentColours: readonly Rgb[] = [];

/** Пиксели кадра: каждая клетка сетки залита своим цветом. */
function frameOf(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = Math.floor((y / height) * 3) * 3 + Math.floor((x / width) * 3);
      const [r, g, b] = currentColours[cell];
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = 255;
    }
  }
  return { data, width, height };
}

beforeEach(() => {
  Object.defineProperty(window.HTMLMediaElement.prototype, "play", {
    value: () => Promise.resolve(),
    configurable: true,
  });
  Object.defineProperty(window.HTMLMediaElement.prototype, "srcObject", {
    get: () => null,
    set: () => undefined,
    configurable: true,
  });
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        imageSmoothingQuality: "high",
        drawImage: jest.fn(),
        getImageData: (_x: number, _y: number, width: number, height: number) =>
          frameOf(width, height),
      }) as unknown as CanvasRenderingContext2D
  );
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** Нажать «Снять грань», показав в кадре цвета нужной грани. */
const shoot = (face: Sticker) => {
  currentColours = Array.from({ length: 9 }, () => FACE_COLOUR[face]);
  fireEvent.click(screen.getByRole("button", { name: "Снять грань" }));
};

/** sizes кадра у jsdom-видео всегда нулевые — подвешиваем настоящие. */
function giveVideoSize(width: number, height: number) {
  const video = document.querySelector("video");
  if (!video) throw new Error("видео не появилось в разметке");
  Object.defineProperty(video, "videoWidth", { value: width, configurable: true });
  Object.defineProperty(video, "videoHeight", { value: height, configurable: true });
}

/** Миниатюра первой снятой грани — с неё и начинают пересъёмку. */
const firstTakenThumb = () =>
  screen.getAllByRole("button", { name: /^Переснять грань/ })[0];

describe("CameraCapture: отмена пересъёмки", () => {
  it("после отмены пересъёмки всех шести граней снова доступно «Снять заново»", async () => {
    const device = controllableDevice();
    render(<CameraCapture onRecognised={jest.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Включить камеру" }));
    await act(async () => {
      device.grant(0)(fakeStream());
    });
    giveVideoSize(100, 80);

    for (const face of CAPTURE_ORDER) shoot(face);
    expect(screen.getByRole("button", { name: "Снять заново" })).toBeTruthy();

    // Пересъёмка первой грани, потом передумали и остановили камеру.
    fireEvent.click(firstTakenThumb());
    await act(async () => {
      device.grant(1)(fakeStream());
    });
    fireEvent.click(screen.getByRole("button", { name: "Остановить камеру" }));

    // Камера выключена и выбор грани забыт: можно начать новую съёмку с нуля.
    expect(screen.getByRole("button", { name: "Снять заново" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Доснять грани" })).toBeNull();
  });

  it("отмена пересъёмки в середине съёмки возвращает к следующей неснятой грани", async () => {
    const device = controllableDevice();
    render(<CameraCapture onRecognised={jest.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Включить камеру" }));
    await act(async () => {
      device.grant(0)(fakeStream());
    });
    giveVideoSize(100, 80);

    shoot("F");
    shoot("R");
    shoot("B");

    // В середине съёмки взяли пересъёмку F — камера заперта на ней.
    fireEvent.click(firstTakenThumb());
    expect(document.body.textContent).toContain("Грань 1 из 6");

    fireEvent.click(screen.getByRole("button", { name: "Остановить камеру" }));
    fireEvent.click(screen.getByRole("button", { name: "Доснять грани" }));
    await act(async () => {
      device.grant(1)(fakeStream());
    });

    // Продолжили с того же места, где остановились, а не с раздумавшейся грани.
    expect(document.body.textContent).toContain("Грань 4 из 6");
  });
});
