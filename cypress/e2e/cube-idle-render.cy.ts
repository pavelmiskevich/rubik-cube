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
  WebGLRenderingContext?: { prototype: object };
  WebGL2RenderingContext?: { prototype: object };
}

function countDraws(win: DrawCountingWindow) {
  win.__draws = 0;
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
 * троттлит requestAnimationFrame до ~1 Гц, и поворот за 320 мс схлопывается
 * в один тик анимации — носители invalidate() почти не исполняются.
 * Гоняем rAF таймером на 16 мс и снимаем prefers-reduced-motion (при
 * «reduce» поворот мгновенный, тиков нет вовсе). Первый тест идёт без этого.
 */
let driveTurn = false;

function prepareWindow(win: DrawCountingWindow) {
  countDraws(win);
  if (!driveTurn) return;
  win.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    win.setTimeout(() => cb(win.performance.now()), 16)) as typeof win.requestAnimationFrame;
  win.cancelAnimationFrame = ((id: number) => win.clearTimeout(id)) as typeof win.cancelAnimationFrame;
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
   * Прирост счётчика за окно до тишины: считаем, пока 900 мс подряд не
   * приходит ни одного вызова отрисовки (кадры поворота идут каждые
   * 16–200 мс — тишина раньше времени не наступит), но не дольше 6 с.
   * Фиксированный wait сюда не годится: цена кадра на программном WebGL
   * непредсказуема, а фиксированное окно резало бы зелёный прогон на CI.
   */
  const quietDelta = (win: Cypress.AUTWindow, quietMs = 900, timeoutMs = 6000) => {
    const start = draws(win);
    let last = start;
    let lastChange = Date.now();
    const deadline = Date.now() + timeoutMs;
    const step = (): Cypress.Chainable<number> =>
      cy.wait(300, { log: false }).then(() => {
        const now = draws(win);
        if (now !== last) {
          last = now;
          lastChange = Date.now();
        }
        if (Date.now() - lastChange >= quietMs || Date.now() >= deadline) {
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
     * Поворот запускается НЕ жестом по холсту, а кнопкой «Шаг вперёд» урока
     * `/learn/notation`: она гоняет тот же программный `rotateSlice`, каким
     * жест крутит слой в тренажёре. Жест сюда не годился: луч из точного
     * центра холста при камере [5, 5, 5] идёт по прямой x = y = z, мимо всех
     * 54 стикеров, — отрисовки создавало вращение камеры, и тест оставался
     * зелёным даже без invalidate() в rotateSlice. На уроке OrbitControls
     * без дела (камеру никто не трогает, ручной жест по стикеру в режиме
     * «Посмотреть» отключён), поэтому прирост счётчика — это тики анимации.
     *
     * Тик `animate` меряет прогресс реальным временем и на каждый тик
     * просит полный кадр сцены (~209 вызовов), поэтому тиков в поворот
     * влезает столько, сколько машина успевает отрисовать. На GPU это
     * 15–20 кадров, а в CI GitHub (Electron без GPU, программный WebGL)
     * кадр стоил ~200 мс: за поворот приходило 2–3 кадра, и зелёный прогон
     * давал 601 вызов — почти как красный. Отсюда два рычага: маленький
     * холст (программный рендер тормозит именно заполнение пикселей) и
     * скорость урока 0,5× (поворот 640 мс вместо 320). С ними даже на
     * программном WebGL за окно приходят тысячи вызовов, а без invalidate()
     * из тика rotateSlice — лишь кадры старта и завершения (<900): порог
     * 1500 такой прогон ловит на любой машине.
     */
    driveTurn = true;
    cy.visit("/learn/notation");
    driveTurn = false;
    cy.get("canvas").should("exist");
    // маленький холст: в CI без GPU цена кадра — это заполнение пикселей
    cy.viewport(500, 400);
    // поворот вдвое длиннее: больше тиков анимации попадает в окно замера
    cy.contains("button", "0,5×").click();
    // куб собрался и отрисован: сцена вообще выходила на холст
    cy.window().should((win) => expect(draws(win)).to.be.greaterThan(50));
    // остаток монтирования, ресайза и расстановки старта пусть догорят
    cy.wait(2500);
    // покой до поворота: иначе кадры расстановки исказили бы прирост
    let settled = 0;
    cy.window().then((win) => {
      settled = draws(win);
    });
    cy.wait(1500);
    cy.window().should((win) => {
      expect(draws(win)).to.equal(settled);
    });

    cy.contains("button", "Шаг вперёд").click();
    // ход действительно сыграл: счётчик ходов сдвинулся
    cy.contains("Ход 1 из 1");
    cy.window().then((win) =>
      quietDelta(win).then((delta) => {
        expect(delta, `вызовов отрисовки за поворот: ${delta}`).to.be.greaterThan(1500);
      })
    );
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
