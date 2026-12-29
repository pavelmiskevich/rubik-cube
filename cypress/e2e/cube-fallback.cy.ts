/**
 * Запасной вид без WebGL (#131).
 *
 * Если контекст не создаётся (старое устройство, выключенное аппаратное
 * ускорение, потерянный контекст), React-граница внутри куба подменяет его
 * статичной заглушкой: текст урока, шаги и кнопки остаются рабочими, а
 * человек не видит страницу ошибки.
 *
 * Отключение WebGL — подменой `getContext` до скриптов страницы: three.js
 * получает null и бросает, R3F v9 пересобирает ошибку в рендер, граница
 * ловит. Слушатель снимается после набора, чтобы другие спеки не отравились.
 */
interface WebGLPatchableWindow extends Window {
  HTMLCanvasElement: typeof HTMLCanvasElement;
}

function blockWebGL(win: WebGLPatchableWindow) {
  const proto = win.HTMLCanvasElement.prototype;
  const original = proto.getContext;
  proto.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
    if (String(type).indexOf("webgl") !== -1) return null;
    return (original as unknown as (t: string, ...a: unknown[]) => unknown).call(this, type, ...args);
  } as typeof proto.getContext;
}

describe("3D-куб без WebGL", () => {
  before(() => Cypress.on("window:before:load", blockWebGL));
  after(() => Cypress.off("window:before:load", blockWebGL));

  const fallback = () => cy.get('[data-testid="cube-unavailable"]');

  it("на тренажёре: вместо куба — заглушка, страница живая", () => {
    cy.visit("/trainer");
    fallback().should("be.visible");
    fallback().should("contain.text", "3D-куб недоступен в этом браузере");
    cy.contains("h1", "3D-тренажёр").should("be.visible");
    // холст так и не появился: граница заменила собой весь Canvas
    cy.get("canvas").should("not.exist");
  });

  it("в уроке: шаг открывается и навигация живёт с заглушкой вместо куба", () => {
    cy.visit("/learn/cross");
    // без куба маркером гидратации служит сама заглушка
    fallback().should("be.visible");

    cy.get('button[aria-current="step"]').should("contain.text", "1.");
    cy.get("ol > li > button").eq(1).click();
    cy.get('button[aria-current="step"]').should("contain.text", "2.");

    /*
      Плеер без куба молчит: cube === null, и playStep выходит сразу —
      проигрывать повороты нечем. «Урок доступен» здесь честно значит:
      выбор шагов работает, клики не падают в ошибку, страница читается.
    */
    cy.contains("button", "Шаг вперёд").click();
    cy.contains("button", "Шаг вперёд").should("not.be.disabled");
    fallback().should("be.visible");
  });
});
