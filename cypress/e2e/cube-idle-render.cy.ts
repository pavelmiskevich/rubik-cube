/**
 * Покой 3D-куба (#131): без анимации и движения камеры сцена не должна
 * запрашивать кадры. Считаем настоящие вызовы отрисовки WebGL: оборачиваем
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

describe("3D-куб в покое", () => {
  before(() => Cypress.on("window:before:load", countDraws));
  after(() => Cypress.off("window:before:load", countDraws));

  const draws = (win: DrawCountingWindow) => win.__draws;

  it("не рисует, пока ничего не происходит", () => {
    cy.visit("/trainer");
    cy.get("canvas").should("exist");
    // куб собрался и отрисован: сцена вообще выходила на холст
    cy.window().should((win) => expect(draws(win as DrawCountingWindow)).to.be.greaterThan(50));
    // остаток монтирования (окружение, тень, дозорные кадры) пусть догорит
    cy.wait(2500);

    let before = 0;
    cy.window().then((win) => {
      before = draws(win as DrawCountingWindow);
    });
    cy.wait(3000);
    cy.window().should((win) => {
      expect(draws(win as DrawCountingWindow) - before).to.equal(0);
    });
  });

  it("рисует, пока идёт поворот слоя", () => {
    cy.visit("/trainer");
    cy.get("canvas").should("exist");
    cy.window().should((win) => expect(draws(win as DrawCountingWindow)).to.be.greaterThan(50));
    cy.wait(2500);

    let before = 0;
    cy.window().then((win) => {
      before = draws(win as DrawCountingWindow);
      const canvas = win.document.querySelector("canvas")!;
      const box = canvas.getBoundingClientRect();
      const fire = (type: string, x: number, y: number) =>
        canvas.dispatchEvent(
          new win.PointerEvent(type, {
            pointerId: 1,
            pointerType: "mouse",
            isPrimary: true,
            bubbles: true,
            clientX: x,
            clientY: y,
            buttons: type === "pointerup" ? 0 : 1,
          })
        );
      // жест по центральному стикеру: вниз-вправо — слой доигрывается
      const cx = box.x + box.width / 2;
      const cy0 = box.y + box.height / 2;
      fire("pointerdown", cx, cy0);
      for (let i = 1; i <= 8; i++) {
        fire("pointermove", cx + i * 11, cy0 + i * 10);
      }
      fire("pointerup", cx + 90, cy0 + 80);
    });
    cy.wait(1200); // длительность поворота 300 мс + запас на кадры
    cy.window().should((win) => {
      expect(draws(win as DrawCountingWindow) - before).to.be.greaterThan(10);
    });
  });
});
