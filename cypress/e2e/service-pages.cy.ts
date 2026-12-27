/*
  Issue #128: служебные страницы и метаданные — то, что посетитель и поисковик
  видят первыми. Набор базовый и работает без базы: страница 404, robots,
  sitemap и метаданные главной статичны.
*/

describe("Страница 404", () => {
  it("несуществующий адрес отвечает 404 русской страницей в оформлении сайта", () => {
    /*
      404 здесь и есть ожидаемый ответ, поэтому обоим обращениям отключён
      failOnStatusCode: по умолчанию Cypress считает любой не-2xx ошибкой.
    */
    cy.request({ url: "/net-takogo-adresa", failOnStatusCode: false })
      .its("status")
      .should("eq", 404);
    cy.visit("/net-takogo-adresa", { failOnStatusCode: false });
    cy.contains("h1", "Страница не найдена");
    cy.contains("a", "Курс").should("have.attr", "href", "/learn");
    cy.contains("a", "На главную").should("have.attr", "href", "/");
    // Фреймворковая английская страница не должна пробиваться ни в каком виде.
    cy.contains("This page could not be found").should("not.exist");
  });
});

describe("robots.txt и sitemap.xml", () => {
  it("robots открывает сайт, закрывает внутренние страницы и указывает карту", () => {
    cy.request("/robots.txt").then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body).to.include("Disallow: /styleguide");
      expect(response.body).to.include("Disallow: /profile");
      expect(response.body).to.include("Disallow: /login");
      expect(response.body).to.include("Disallow: /register");
      expect(response.body).to.match(/Sitemap: https?:\/\//);
    });
  });

  it("sitemap перечисляет уроки и инструменты без внутренних страниц", () => {
    cy.request("/sitemap.xml").then((response) => {
      expect(response.status).to.eq(200);
      expect(response.body).to.include("/learn/notation");
      expect(response.body).to.include("/solve");
      expect(response.body).to.include("/timer");
      expect(response.body).to.include("/trainer");
      expect(response.body).not.to.include("/styleguide");
      expect(response.body).not.to.include("/login");
    });
  });
});

describe("Метаданные страниц", () => {
  it("заголовок и описание главной — единое название и русский текст", () => {
    cy.visit("/");
    cy.title().should("include", "RubikPlatform").and("not.include", "Rubik's Cube Platform");
    cy.get('meta[name="description"]')
      .should("have.attr", "content")
      .and("include", "кубик");
  });

  it("главная даёт картинку и заголовок для ссылок, сайт — свои значки", () => {
    cy.visit("/");
    cy.get('meta[property="og:image"]').should("exist");
    cy.get('meta[property="og:title"]').should("exist");
    cy.get('meta[property="og:locale"]').should("have.attr", "content", "ru_RU");
    cy.get('link[rel="icon"]').should("exist");
    cy.get('link[rel="apple-touch-icon"]').should("exist");
  });

  it("урок несёт собственное описание из своего summary", () => {
    /*
      Ожидаемое описание берём не из кода (webpack-сборке Cypress алиас "@/…"
      недоступен), а с самой страницы курса: если summary изменится, тест
      подхватит его сам.
    */
    cy.visit("/learn");
    // Карточка: li > Card > [p «Урок N», h3 со ссылкой, p summary, …].
    cy.get('a[href="/learn/notation"]')
      .closest("li")
      .find("p")
      .eq(1)
      .then(($p) => $p.text().replace(/\s+/g, " ").trim())
      .then((summary) => {
        expect(summary.length).to.be.greaterThan(0);
        cy.visit("/learn/notation");
        cy.get('meta[name="description"]')
          .should("have.attr", "content")
          .then((content: unknown) => {
            // Cypress отдаёт здесь значение атрибута строкой, но TS-перегрузка
            // "have.attr" всё ещё считает субъектом элемент (проверка типов
            // спеков из #229 это вскрыла); сужение явно, поведение не меняется.
            expect((content as string).replace(/\s+/g, " ").trim()).to.eq(summary);
          });
      });
  });

  it("внутренний styleguide закрыт от индексации", () => {
    cy.visit("/styleguide");
    cy.get('meta[name="robots"]').should("have.attr", "content").and("include", "noindex");
  });
});
