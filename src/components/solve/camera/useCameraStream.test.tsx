/**
 * @jest-environment jsdom
 */

/*
  Жизненный цикл камеры (#182): уход со страницы во время запроса разрешения
  обязан отменить и незавершённую попытку. Иначе браузер передаст поток
  сохранившемуся экземпляру страницы, хук примет его и войдёт в съёмку, а
  индикатор камеры загорится там, где камеры уже не ждут. Поздно выданный
  поток нужно остановить немедленно, а после возврата человек должен мочь
  начать новую съёмку.

  Устройство подменено: в jsdom нет getUserMedia, а тесту важно держать в
  руках момент «браузер выдал поток» — иначе гонку pagehide и разрешения
  не поймать.
*/

import { act, render, renderHook } from "@testing-library/react";
import { useCameraStream } from "./useCameraStream";

/** Поддельная дорожка: видно, остановили ли её, и навешан ли слушатель ended. */
function fakeTrack() {
  return { stop: jest.fn(), addEventListener: jest.fn() };
}

/** Поддельный поток: хук использует только дорожки и подписку на ended. */
function fakeStream() {
  const video = fakeTrack();
  return {
    stream: {
      getTracks: () => [video],
      getVideoTracks: () => [video],
    } as unknown as MediaStream,
    video,
  };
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

describe("useCameraStream: уход со страницы при незавершённом запросе", () => {
  it("pagehide во время запроса отменяет попытку, а поздно выданный поток сразу останавливается", async () => {
    const device = controllableDevice();
    const { result } = renderHook(() => useCameraStream());

    await act(async () => {
      void result.current.start();
    });
    expect(result.current.status).toBe("starting");
    expect(device.getUserMedia).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    // Браузер «проспал» уход и выдаёт поток только теперь.
    const late = fakeStream();
    await act(async () => {
      device.grant()(late.stream);
    });

    expect(result.current.status).not.toBe("live");
    expect(late.video.stop).toHaveBeenCalledTimes(1);
  });

  it("после ухода со страницы можно начать новую съёмку заново", async () => {
    const device = controllableDevice();
    const { result } = renderHook(() => useCameraStream());

    await act(async () => {
      void result.current.start();
    });
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    const late = fakeStream();
    await act(async () => {
      device.grant(0)(late.stream);
    });

    // Вернулись и включили камеру снова: новый поток принят, прежний стоит.
    await act(async () => {
      void result.current.start();
    });
    expect(result.current.status).toBe("starting");

    const fresh = fakeStream();
    await act(async () => {
      device.grant(1)(fresh.stream);
    });

    expect(result.current.status).toBe("live");
    expect(fresh.video.stop).not.toHaveBeenCalled();
    expect(late.video.stop).toHaveBeenCalledTimes(1);
  });

  it("pagehide, когда ничего не идёт, не выдумывает проблему", () => {
    controllableDevice();
    const { result } = renderHook(() => useCameraStream());

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(result.current.status).toBe("idle");
    expect(result.current.problem).toBeNull();
  });
});

/*
  Микрокадр (#224): виртуальная камера способна отдать кадр 3×3 пикселя.
  Под середины клеток сетки 3×3 в таком кадре не остаётся ни одного пикселя,
  цвета становятся undefined и NaN, и распознавание зависает в бесконечном
  цикле. Такой кадр нельзя даже подносить к холсту.
*/
describe("useCameraStream: микрокадр", () => {
  let camera: ReturnType<typeof useCameraStream> | null = null;

  /** Страница с видео: grab читает размеры кадра из примонтированного элемента. */
  function Harness() {
    camera = useCameraStream();
    return <video ref={camera.videoRef} />;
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
    // Без подмены jsdom рисовал бы «Not implemented» и возвращал null —
    // и старый код доходил бы до getImageData с правдоподобной картинкой.
    jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () =>
        ({
          imageSmoothingQuality: "high",
          drawImage: jest.fn(),
          getImageData: (_x: number, _y: number, width: number, height: number) => ({
            data: new Uint8ClampedArray(width * height * 4),
            width,
            height,
          }),
        }) as unknown as CanvasRenderingContext2D
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("кадр короче 12 пикселей по короткой стороне не доходит до холста", async () => {
    const device = controllableDevice();
    render(<Harness />);

    await act(async () => {
      void camera!.start();
    });
    const stream = fakeStream();
    await act(async () => {
      device.grant()(stream.stream);
    });
    expect(camera!.status).toBe("live");

    const video = document.querySelector("video");
    if (!video) throw new Error("видео не появилось в разметке");
    Object.defineProperty(video, "videoWidth", { value: 4, configurable: true });
    Object.defineProperty(video, "videoHeight", { value: 4, configurable: true });

    const createElement = jest.spyOn(document, "createElement");

    expect(camera!.grab()).toBeNull();
    expect(createElement).not.toHaveBeenCalledWith("canvas");
  });
});
