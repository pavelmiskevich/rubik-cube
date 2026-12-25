/*
  Сценарий замера нагрузки в браузере Cypress (#253). В specPattern не входит —
  CI его не видит, прогон вручную (или через scripts/qa/load-cube-electron.ps1)
  поверх поднятого `next dev`:

    npx cypress run --config specPattern=cypress/qa/*.cy.ts --spec cypress/qa/load-cube.cy.ts --env phase=idle
    npx cypress run --config specPattern=cypress/qa/*.cy.ts --spec cypress/qa/load-cube.cy.ts --env phase=rotate

  Фаза idle — 20 секунд покоя на странице с кубом, фаза rotate — ~25 секунд
  жестов по канвасу (стикер — поворот слоя, пустое место — обзор). Перед фазой
  в load-marker.txt пишется метка: обёртка ждёт её и только тогда открывает
  окно замера, чтобы в него не попал запуск Cypress. Там же — фактический
  WebGL-рендерер Electron: проверим, аппаратный ли это ANGLE или программный
  SwiftShader (в конфиге выбора отрисовки нет).
*/

const phase = Cypress.env("phase") || "idle";

describe(`нагрузка: куб на /trainer, фаза ${phase}`, () => {
  it("открывает страницу и живёт в ней", () => {
    cy.visit("/trainer");
    cy.get("canvas").should("exist");

    cy.window().then((w) => {
      const c = w.document.querySelector("canvas");
      const gl = c && (c.getContext("webgl2") || c.getContext("webgl"));
      let renderer = "no-webgl";
      if (gl) {
        const ext = gl.getExtension("WEBGL_debug_renderer_info") as {
          UNMASKED_RENDERER_WEBGL: number;
        } | null;
        renderer = ext
          ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
          : String(gl.getParameter(gl.RENDERER));
      }
      cy.log(`WebGL renderer: ${renderer}`);
      // маркер стартовал — обёртка (scripts/qa/load-cube-electron.ps1) с этого
      // момента открывает окно замера, чтобы оно не захватило запуск Cypress.
      // cy.log в stdout прогона не попадает, поэтому рендерер — в маркере
      cy.writeFile("load-marker.txt", `${phase} renderer=${renderer}`);
    });

    if (phase === "idle") {
      cy.wait(20000);
      return;
    }

    // дать сцене дорисоваться окружение, затем крутить ~25 секунд
    cy.wait(3000);
    for (let i = 0; i < 55; i++) {
      cy.get("canvas")
        .trigger("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 640, clientY: 360, button: 0, buttons: 1, bubbles: true })
        .trigger("pointermove", { pointerId: 1, pointerType: "mouse", clientX: 690, clientY: 400, buttons: 1, bubbles: true })
        .trigger("pointermove", { pointerId: 1, pointerType: "mouse", clientX: 740, clientY: 450, buttons: 1, bubbles: true })
        .trigger("pointerup", { pointerId: 1, pointerType: "mouse", clientX: 740, clientY: 450, button: 0, bubbles: true });
      cy.get("canvas")
        .trigger("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 120, clientY: 110, button: 0, buttons: 1, bubbles: true })
        .trigger("pointermove", { pointerId: 1, pointerType: "mouse", clientX: 430, clientY: 150, buttons: 1, bubbles: true })
        .trigger("pointermove", { pointerId: 1, pointerType: "mouse", clientX: 520, clientY: 170, buttons: 1, bubbles: true })
        .trigger("pointerup", { pointerId: 1, pointerType: "mouse", clientX: 520, clientY: 170, button: 0, bubbles: true });
      cy.wait(300);
    }
    cy.wait(2000);
  });
});
