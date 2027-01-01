/**
 * Доска тренажёра (#132): перемешивание, ходы кнопками, отмена, сброс и
 * признак «собрано» — всем этим пользуются с одних кнопок, не касаясь холста.
 *
 * Признаком, что куб слушает кнопки, служит сама панель: повороты граней
 * недоступны, пока WebGL-сцена не собрана. Ждать только canvas нельзя — он
 * стоит и в серверной разметке, и клик по негидратированной кнопке уходит
 * в никуда.
 *
 * «Собрано» проверяется четвёркой R: R⁴ — тождество, детерминированный сбор
 * без гадания, что нарисовал генератор. Случайный скрамбл кнопками в e2e не
 * собирается — разбор скрамбла закрыт юнит-тестами движка и компонентными
 * тестами доски.
 */
/**
 * Подмена requestAnimationFrame для прогона в скрытом окне браузера на CI:
 * без неё браузер троттлит кадры до ~1 Гц, и 20-ходовой скрамбл (~27 четвертей)
 * не успевает доиграться за разумный таймаут. Гоняем rAF таймером на 16 мс,
 * как в cypress/e2e/cube-idle-render.cy.ts.
 */
function driveAnimation(win: Cypress.AUTWindow) {
  win.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    win.setTimeout(() => cb(win.performance.now()), 16)) as typeof win.requestAnimationFrame;
  win.cancelAnimationFrame = ((id: number) => win.clearTimeout(id)) as typeof win.cancelAnimationFrame;
}

describe("Тренажёр: скрамбл, ходы и сброс кнопками", () => {
  before(() => Cypress.on("window:before:load", driveAnimation));
  after(() => Cypress.off("window:before:load", driveAnimation));
  const movesLine = () => cy.get('[data-testid="trainer-moves"]');
  const scrambleLine = () => cy.get('[data-testid="trainer-scramble"]');
  const status = () => cy.get('[role="status"]');
  const turnR = () =>
    cy.get('button[aria-label="Повернуть правую грань по часовой стрелке (R)"]');
  const undo = () => cy.contains("button", "Отменить ход");

  function openTrainer() {
    cy.visit("/trainer");
    turnR().should("not.be.disabled");
  }

  it("четвёрка R собирает куб, отмена хода распускает обратно", () => {
    openTrainer();
    status().should("have.text", "");
    movesLine().should("have.text", "");
    undo().should("be.disabled");

    turnR().click();
    movesLine().should("have.text", "R");
    undo().should("not.be.disabled");
    turnR().click();
    turnR().click();
    turnR().click();

    movesLine().should("have.text", "R R R R");
    status().should("contain.text", "Куб собран!");

    // Отмена выдерживает паузу на доыгрыш жеста в полёте, поэтому ждём с запасом.
    undo().click();
    cy.get('[data-testid="trainer-moves"]', { timeout: 8000 }).should("have.text", "R R R");
    status().should("not.contain.text", "Куб собран!");
  });

  it("перемешивает в строку ходов и сбрасывает всё", () => {
    openTrainer();

    cy.contains("button", "Перемешать").click();
    scrambleLine().then(($el) => {
      const notation = $el.text().trim();
      const tokens = notation.split(" ");
      // Ходы в нотации WCA: буква грани и, если нужно, штрих или двойка.
      expect(tokens.length, `скрамбл: «${notation}»`).to.be.greaterThan(15);
      expect(
        tokens.every((token) => /^[UDLRFB]('|2)?$/.test(token)),
        `скрамбл: «${notation}»`
      ).to.equal(true);

      // Отыгрыш идёт вслух: строка ходов догоняет скрамбл по мере поворотов
      // и в конце равна ему — сыграно ровно то, что показано.
      cy.get('[data-testid="trainer-moves"]', { timeout: 45000 }).should("have.text", notation);
    });
    status().should("not.contain.text", "Куб собран!");

    cy.contains("button", "Сбросить").click();
    movesLine().should("have.text", "");
    scrambleLine().should("not.exist");
    status().should("have.text", "");

    // Куб пересобран и снова слушается: строка начинается с нуля.
    turnR().should("not.be.disabled");
    turnR().click();
    movesLine().should("have.text", "R");
  });
});
