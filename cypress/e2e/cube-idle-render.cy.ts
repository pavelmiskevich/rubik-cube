/**
 * Покой 3D-куба (#131): без анимации и движения камеры сцена не должна
 * запрашивать кадры, а во время поворота слоя — обязана рисовать каждый тик
 * анимации. Считаем настоящие вызовы отрисовки WebGL: оборачиваем
 * drawArrays/drawElements обоих версий контекста до скриптов страницы и
 * сверяем счётник до и после окна тишины. На `frameloop="always"` здесь
 * около сотни вызовов в секунду; в требовании — ровно ноль.
 */
interface DrawCountingWindow extends Window {
  __draws: number;
  __rafFired: number;
  __rafPending: number;
  WebGLRenderingContext?: { prototype: object };
  WebGL2RenderingContext?: { prototype: object };
}

function countDraws(win: DrawCountingWindow) {
  win.__draws = 0;
  win.__rafFired = 0;
  win.__rafPending = 0;
  const wrap = (proto?: object) => {
    if (!proto) return;
    for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
      const original = (proto as Record<string, unknown>)[name];
      if (typeof original !== "function") continue;
      (proto as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]) {
        win.__draws += 1;
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      };
    }
  };
  wrap(win.WebGLRenderingContext?.prototype);
  wrap(win.WebGL2RenderingContext?.prototype);
}

/**
 * Подмена только для теста про поворот: в скрытом окне Electron браузер
 * троттлит requestAnimationFrame до ~1 Гц, и поворот схлопывается в один
 * тик анимации — носители invalidate() почти не исполняются.
 * Гоняем rAF таймером на 16 мс и снимаем prefers-reduced-motion (при
 * «reduce» поворот мгновенный, тиков нет вовсе). Первый тест идёт без этого.
 */
let driveTurn = false;

function prepareWindow(win: DrawCountingWindow) {
  countDraws(win);
  if (!driveTurn) return;
  win.__rafFired = 0;
  const pending = new Set<number>();
  win.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    let id = 0;
    id = win.setTimeout(() => {
      pending.delete(id);
      win.__rafPending = pending.size;
      win.__rafFired += 1;
      cb(win.performance.now());
    }, 16);
    pending.add(id);
    win.__rafPending = pending.size;
    return id;
  }) as typeof win.requestAnimationFrame;
  win.cancelAnimationFrame = ((id: number) => {
    pending.delete(id);
    win.__rafPending = pending.size;
    win.clearTimeout(id);
  }) as typeof win.cancelAnimationFrame;
  const realMatchMedia = win.matchMedia.bind(win);
  win.matchMedia = ((query: string) =>
    query.includes("prefers-reduced-motion")
      ? ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        } as unknown as MediaQueryList)
      : realMatchMedia(query)) as typeof win.matchMedia;
}

describe("3D-куб в покое", () => {
  before(() => Cypress.on("window:before:load", prepareWindow));
  after(() => Cypress.off("window:before:load", prepareWindow));

  const draws = (win: Cypress.AUTWindow) => (win as unknown as DrawCountingWindow).__draws;

  /*
   * Прирост счётчика от нуля `start` до тишины: считаем, пока 2000 мс подряд
   * не приходит ни одного вызова отрисовки и пуста очередь подменённого rAF
   * (`__rafPending === 0`), но не дольше 25 с. В скрытом окне браузера на CI
   * фоновые `setTimeout` троттлятся до ~1000 мс, и финальная цепочка
   * `animate() -> invalidate() -> loop()` занимает два таймера (~2,0–2,2 с),
   * поэтому без учёта `__rafPending` ожидание выходило на один кадр раньше,
   * а последний кадр (+167 вызовов) долетал уже во время проверки покоя (#282).
   * Жёсткий `timeoutMs` сохраняет отлов утечки рендера в покое.
   */
  const quietDelta = (win: Cypress.AUTWindow, start: number, quietMs = 2000, timeoutMs = 25000) => {
    const w = win as unknown as DrawCountingWindow;
    let last = start;
    let lastActivity = Date.now();
    const deadline = Date.now() + timeoutMs;
    const step = (): Cypress.Chainable<number> =>
      cy.wait(300, { log: false }).then(() => {
        const now = draws(win);
        if (now !== last || w.__rafPending > 0) {
          last = now;
          lastActivity = Date.now();
        }
        if (Date.now() - lastActivity >= quietMs || Date.now() >= deadline) {
          return cy.wrap(now - start, { log: false });
        }
        return step();
      });
    return step();
  };

  it("не рисует, пока ничего не происходит", () => {
    cy.visit("/trainer");
    cy.get("canvas").should("exist");
    // куб собрался и отрисован: сцена вообще выходила на холст
    cy.window().should((win) => expect(draws(win)).to.be.greaterThan(50));
    // остаток монтирования (окружение, тень, дозорные кадры) пусть догорит
    cy.wait(2500);

    let before = 0;
    cy.window().then((win) => {
      before = draws(win);
    });
    cy.wait(3000);
    cy.window().should((win) => {
      expect(draws(win) - before).to.equal(0);
    });
  });

  it("рисует, пока идёт поворот слоя", () => {
    /*
     * Поворот запускается НЕ жестом по холсту, а кнопками «Шаг вперёд»/
     * «Шаг назад» урока `/learn/notation`: они гоняют тот же программный
     * `rotateSlice`, каким жест крутит слой в тренажёре. Жест сюда не годился:
     * луч из точного центра холста при камере [5, 5, 5] идёт по прямой
     * x = y = z, мимо всех 54 стикеров, — отрисовки создавало вращение
     * камеры, и тест оставался зелёным даже без invalidate() в rotateSlice.
     * На уроке OrbitControls без дела (камеру никто не трогает, ручной жест
     * по стикеру в режиме «Посмотреть» отключён), поэтому прирост счётчика —
     * это тики анимации.
     *
     * В скрытом окне Electron браузер троттлит rAF до ~1 Гц — без подмены rAF
     * таймером на 16 мс (prepareWindow) поворот за 640 мс схлопывается в один
     * тик, и зелёная сборка не отличалась бы от красной. Порог 2200 мерился
     * на прод-сборке с программным WebGL (--disable-gpu, холст 453×340,
     * скорость 0,5×): без invalidate() из тика rotateSlice в окно попадают
     * только стартово-финальные кадры полуходов (~1500 на пяти полуходах),
     * с ним — уверенные 4500+.
     */
    /*
     * Флаг ставим до visit и НЕ сбрасываем сразу: присваивание в теле теста
     * исполняется синхронно, ещё пока cy.visit стоит в очереди, — сброс
     * здесь возвращал бы driveTurn=false раньше, чем наступал
     * window:before:load, и подмена не ставилась бы вовсе. Тест второй в
     * файле и последний, обработчик снимается хуком after().
     */
    driveTurn = true;
    cy.visit("/learn/notation");
    cy.get("canvas").should("exist");
    // маленький холст: в CI без GPU цена кадра — это заполнение пикселей
    cy.viewport(500, 400);
    // запоминаем счётчик до переключения шага: при пересборке куба старый
    // счётчик уже > 50, и нужно дождаться отрисовки именно нового <Canvas>
    let beforeStep = 0;
    cy.window().then((win) => {
      beforeStep = draws(win);
    });
    // шаг 5 («Двойка — пол-оборота»): алгоритм R2 U2 даёт 4 последовательные
    // четверти при нажатии «Играть» без схлопывания быстрых кликов в busyRef,
    // и шаг не последний — бейдж «Урок пройден» не сдвигает разметку (#282)
    cy.contains("button", "Двойка — пол-оборота").click();
    cy.contains("Ход 0 из 2");
    // поворот вдвое длиннее: больше тиков анимации попадает в окно замера
    cy.contains("button", "0,5×").click();
    // куб шага 5 собрался и отрисован: сцена действительно вышла на новый холст
    cy.window().should((win) => expect(draws(win)).to.be.greaterThan(beforeStep + 50));
    // остаток монтирования, ресайза и расстановки старта пусть догорят
    cy.window().then((win) => quietDelta(win, draws(win), 2000, 15000));
    // покой до поворота: иначе кадры расстановки исказили бы прирост
    let settled = 0;
    cy.window().then((win) => {
      settled = draws(win);
    });
    cy.wait(1500);
    cy.window().should((win) => {
      expect(draws(win)).to.equal(settled);
    });

    /*
     * Ноль отсчёта — ПЕРЕД кликом «Играть» и одним блоком команд без пауз:
     * на медленном программном WebGL поворот доиграл бы, пока бежали
     * ассерты, а послекликальное окно поймало бы только «догар». Два двойных
     * хода (R2 U2) при скорости 0,5× задают ~2,56 с последовательной анимации.
     */
    let start = 0;
    let ticks0 = 0;
    cy.window().then((win) => {
      const w = win as unknown as DrawCountingWindow;
      start = w.__draws;
      ticks0 = w.__rafFired;
    });
    cy.contains("button", "Играть").click();
    // оба хода действительно сыграли и проигрыватель остановился сам
    cy.contains("Ход 2 из 2", { timeout: 20000 });
    cy.contains("button", "Ещё раз");
    cy.window().then((win) => {
      const w = win as unknown as DrawCountingWindow;
      return quietDelta(win, start).then((delta) => {
        // числа в сообщении — чтобы провал в CI сам рассказывал, что видно
        const canvas = w.document.querySelector("canvas");
        const diag =
          `отрисовок: ${delta}, тиков шима: ${w.__rafFired - ticks0}, ` +
          `в очереди rAF: ${w.__rafPending}, ` +
          `холст: ${canvas ? `${canvas.width}×${canvas.height}` : "нет"}`;
        expect(delta, `${diag} — ожидалось больше 2200`).to.be.greaterThan(2200);
      });
    });
    // анимация доиграна — покой вернулся сам, кадров никто не просит
    let after = 0;
    cy.window().then((win) => {
      after = draws(win);
    });
    cy.wait(1500);
    cy.window().should((win) => {
      expect(draws(win)).to.equal(after);
    });
  });
});
