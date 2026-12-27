/*
  Issue #129: доступность, найденная аудитом на телефонном экране.
  Проверки ровно по дефектам — ссылки в тексте, размеры областей нажатия,
  холст и кнопки на тренажёре, пробел на таймере. База не нужна.
*/

describe("Ссылки внутри текста", () => {
  it("ссылка «курса» на решателе подчёркнута", () => {
    cy.visit("/solve");
    cy.contains("p a", "курса")
      .should("have.attr", "href", "/learn")
      .and("have.css", "text-decoration-line", "underline");
  });

  it("ссылки в абзаце на странице курса подчёркнуты", () => {
    cy.visit("/learn");
    for (const href of ["/timer", "/trainer"]) {
      cy.get(`main p a[href="${href}"]`).should("have.css", "text-decoration-line", "underline");
    }
  });
});

describe("Вложенность интерактивных элементов", () => {
  /*
    Пункт 1 комментария владельца к #129 (WCAG 4.1.2 nested-interactive):
    ни одна ссылка не должна содержать <button> — двойной таб-стоп и двойная
    роль. Ссылки-кнопки: «Регистрация» в шапке на каждой странице, CTA главной,
    призывы страницы статистики.
  */
  it("на страницах нет ссылок с кнопкой внутри", () => {
    for (const path of ["/", "/stats", "/solve"]) {
      cy.visit(path);
      // Гостевая «Регистрация» есть на каждой из страниц — ориентир, что шапка дорисовалась.
      cy.get('nav a[href="/register"]').should("exist");
      cy.get("a button").should("have.length", 0);
    }
  });

  it("CTA главной — ссылки с кнопочным стилем", () => {
    cy.visit("/");
    cy.contains('main a[href="/learn"]', "Научиться собирать").should(
      "have.class",
      "rounded-control"
    );
    cy.contains('main a[href="/timer"]', "Начать тренировку").should(
      "have.class",
      "rounded-control"
    );
  });
});

describe("Области нажатия", () => {
  it("кнопки «Попробовать» у шагов урока не меньше 24×24", () => {
    cy.visit("/learn/notation");
    cy.get('main button[aria-label^="Попробовать шаг"]').each(($button) => {
      const box = $button[0].getBoundingClientRect();
      expect(box.width, `ширина: ${$button.attr("aria-label")}`).to.be.at.least(24);
      expect(box.height, `высота: ${$button.attr("aria-label")}`).to.be.at.least(24);
    });
    // Шесть шагов в первом уроке — меньше значит, список не дорисовался.
    cy.get('main button[aria-label^="Попробовать шаг"]').should("have.length.at.least", 6);
  });
});

describe("Тренажёр без мыши", () => {
  it("холст подписан, а повороты граней доступны кнопками", () => {
    let consoleErrors: string[] = [];
    cy.visit("/trainer", {
      onBeforeLoad(win) {
        cy.spy(win.console, "error").as("consoleError");
      },
    });
    cy.get("canvas").should("exist");
    // Подпись холста — текст внутри элемента: его читают скринридеры и обходят
    // автоматические аудиты (axe canvas-alt).
    cy.get("canvas").invoke("text").should("contain", "Трёхмерный кубик");

    const turnButtons = () => cy.get('div[role="group"][aria-label="Повороты граней"] button');
    turnButtons().should("have.length", 18);
    // Повороты включаются, когда WebGL-сцена собрана: до этого клики по ним
    // уходят в никуда (canvas стоит и в серверной разметке).
    turnButtons().first().should("not.be.disabled");

    /*
      Клавиатурный путь: кнопка принимает фокус, активация записывает ход в
      строку ходов. Сам {enter} тут не жмут: синтетический Enter в Cypress не
      запускает штатную активацию кнопки, а {tab} не поддерживается вовсе, —
      поэтому активируем сфокусированную кнопку кликом: обработчик тот же.
      Enter и Пробел на кнопке проверяются руками (шаг в описании PR).
    */
    turnButtons().first().focus().click();
    cy.get('[data-testid="trainer-moves"]').should("have.text", "U");

    turnButtons().eq(1).focus();
    cy.focused().should(
      "have.attr",
      "aria-label",
      "Повернуть верхнюю грань против часовой стрелки (U′)"
    );
    cy.focused().click();
    cy.get('[data-testid="trainer-moves"]').should("have.text", "U U'");

    cy.get("@consoleError").then((spy) => {
      const calls = (spy as unknown as sinon.SinonSpy).getCalls();
      consoleErrors = calls.map((call) => call.args.map(String).join(" "));
      expect(consoleErrors, "ошибки в консоли после поворотов с клавиатуры").to.deep.equal([]);
    });
  });
});

describe("Пробел на таймере", () => {
  /*
    Страница приходит из серверной разметки: кнопки и таймер в ней есть сразу,
    а слушателей клавиш ещё нет — они появляются после гидрации. Реальный
    скрамбл вместо «Генерация...» — тот же признак гидрации, что и в
    timer.cy.ts: посланные до него клавиши уходят в страницу без обработчиков,
    и проверка повисла бы на «ждём READY».
  */
  it("пробел при фокусе на кнопке не взводит замер", () => {
    cy.visit("/timer");
    cy.get('[data-testid="scramble"]').should("not.have.text", "Генерация...");
    cy.get('[data-testid="timer"]').should("have.attr", "data-state", "IDLE");

    // Пробел с фокуса на кнопке — клавиша кнопки: замер не взводится и
    // отпускание ничего не запускает (#129).
    cy.contains("button", "Новый скрамбл").trigger("keydown", { code: "Space" });
    cy.contains("button", "Новый скрамбл").trigger("keyup", { code: "Space" });
    cy.wait(200);
    cy.get('[data-testid="timer"]').should("have.attr", "data-state", "IDLE");

    // Без фокуса на кнопке пробел по-прежнему полностью управляет замером.
    cy.get("body").trigger("keydown", { code: "Space" });
    cy.get('[data-testid="timer"]').should("have.attr", "data-state", "READY");
    cy.get("body").trigger("keyup", { code: "Space" });
    cy.get('[data-testid="timer"]').should("have.attr", "data-state", "RUNNING");
    cy.get("body").trigger("keydown", { code: "Space" });
    cy.get('[data-testid="timer"]').should("have.attr", "data-state", "STOPPED");
    cy.get("body").trigger("keyup", { code: "Space" });
    cy.get('[data-testid="timer"]').should("have.attr", "data-state", "IDLE");
  });
});
