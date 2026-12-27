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
     * Убрать invalidate() из тика rotateSlice — и за окно замера приходят
     * лишь 2–3 кадра монтирования и завершения (~600 вызовов) вместо
     * 15–20 кадров поворота (>3000): порог 1500 такой прогон ловит.
     */
    driveTurn = true;
    cy.visit("/learn/notation");
    driveTurn = false;
    cy.get("canvas").should("exist");
    // куб собрался и отрисован: сцена вообще выходила на холст
    cy.window().should((win) => expect(draws(win)).to.be.greaterThan(50));
    // остаток монтирования и INSTANT-расстановка старта пусть догорят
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

    let before = 0;
    cy.window().then((win) => {
      before = draws(win);
    });
    cy.contains("button", "Шаг вперёд").click();
    // ход действительно сыграл: счётчик ходов сдвинулся
    cy.contains("Ход 1 из 1");
    cy.wait(700); // длительность поворота 320 мс + запас на кадры
    cy.window().should((win) => {
      expect(draws(win) - before).to.be.greaterThan(1500);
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
