/*
  Сценарий замера нагрузки в браузере Cypress (#253). В specPattern не входит —
  CI его не видит, прогон вручную (или через scripts/qa/load-cube-electron.ps1)
  поверх поднятого `next dev`:

    npx cypress run --config specPattern=cypress/qa/*.cy.ts --spec cypress/qa/load-cube.cy.ts --env phase=idle
    npx cypress run --config specPattern=cypress/qa/*.cy.ts --spec cypress/qa/load-cube.cy.ts --env phase=rotate

  Фаза idle — 40 секунд покоя на странице с кубом (обёртка снимает 12 проб
  по ~2,5 с ≈ 30 с: покой обязан перекрыть всё окно сэмплера, иначе браузер
  выйдет в середине замера и среднее cpuBrowser будет занижено), фаза rotate —
  ~25 секунд жестов по канвасу (стикер — поворот слоя, пустое место — обзор).
  Маркер пишется в начале окна замера: в idle — сразу, в rotate — после
  прогревочной паузы, чтобы в окно не попали запуск Cypress и простой. Там же —
  фактический WebGL-рендерер Electron: проверим, аппаратный ли это ANGLE или
  программный SwiftShader (в конфиге выбора отрисовки нет).
*/

const phase = Cypress.env("phase") || "idle";

describe(`нагрузка: куб на /trainer, фаза ${phase}`, () => {
  it("открывает страницу и живёт в ней", () => {
    // #253: сравниваем при одинаковом размере окна — первый браузер (Edge)
    // запускается с 1280×800, поэтому и Cypress ставит 1280×800, а не 1000×660.
    cy.viewport(1280, 800);
    cy.visit("/trainer");
    cy.get("canvas").should("exist");

    let renderer = "no-webgl";
    cy.window().then((w) => {
      const c = w.document.querySelector("canvas");
      const gl = c && (c.getContext("webgl2") || c.getContext("webgl"));
      if (gl) {
        const ext = gl.getExtension("WEBGL_debug_renderer_info") as {
          UNMASKED_RENDERER_WEBGL: number;
        } | null;
        renderer = ext
          ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
          : String(gl.getParameter(gl.RENDERER));
      }
      cy.log(`WebGL renderer: ${renderer}`);
    });
    // Маркер стартовал — обёртка (scripts/qa/load-cube-electron.ps1) с этого
    // момента открывает окно замера. cy.log в stdout прогона не попадает,
    // поэтому рендерер — в маркере. Отложенный cy.then: значение renderer
    // готово только после выполнения cy.window().then.
    const writeMarker = () => {
      const id = Cypress.env("markerId");
      // При ручном запуске без обёртки файл не нужен.
      if (typeof id === "string" && /^[a-f0-9]{32}$/.test(id)) {
        cy.then(() => cy.writeFile(`review/load-${id}.txt`, `${phase} renderer=${renderer}`));
      }
    };

    if (phase === "idle") {
      writeMarker();
      // 40 с с запасом перекрывают 12 проб сэмплера (~30 с): страница жива
      // всё окно замера, все пробы снимаются с открытой вкладкой.
      cy.wait(40000);
      return;
    }

    // дать сцене дорисоваться окружение, затем крутить ~25 секунд
    cy.wait(3000);
    // маркер — после прогревочной паузы: начало окна замера снимает жесты, а не простой
    writeMarker();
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

// Без import/export файл считается скриптом, и `phase` попадает в глобальную
// область проверки типов cypress/ (#234) — эта строка делает файл модулем.
export {};
