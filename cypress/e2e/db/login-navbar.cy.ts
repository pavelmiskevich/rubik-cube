/**
 * Шапка после входа по почте и паролю (#213) на живом сервере с базой.
 *
 * Форма входила серверным действием: серверный signIn ставил cookie, а
 * NEXT_REDIRECT делал мягкий переход — SessionProvider о входе не узнавал,
 * и шапка до полной перезагрузки показывала «Войти / Регистрация» там, где
 * /profile уже отрисовался вошедшим. Это зеркало #104: выход починили
 * клиентским signOut — вход чинят клиентским signIn.
 *
 * Проверка без cy.visit() после входа: любая перезагрузка подняла бы сессию
 * с сервера и скрыла дефект.
 */
const PASSWORD = "e2e-password-1";

/** Свой адрес клиента, как за прокси: регистрации ограничены пятью на адрес. */
function ownClientAddress() {
  const ip = `203.0.113.${Cypress._.random(1, 254)}`;
  cy.intercept({ url: "/**" }, (req) => {
    req.headers["x-forwarded-for"] = ip;
  });
}

/** Кнопка, которую React уже подхватил: клик по голой разметке теряется. */
function hydrated(selector: string) {
  return cy.get(selector).should(($el) => {
    expect(Object.keys($el[0]).some((key) => key.startsWith("__reactProps"))).to.eq(true);
  });
}

const uniqueEmail = () => `navbar-${Date.now()}-${Cypress._.random(1e6)}@example.test`;

const signedInHeader = () => {
  cy.contains("nav a", "Профиль").should("be.visible");
  cy.contains("nav button", "Выйти").should("be.visible");
  cy.contains("nav a", "Войти").should("not.exist");
};

const signedOutHeader = () => {
  cy.contains("nav a", "Войти").should("be.visible");
  cy.contains("nav button", "Выйти").should("not.exist");
};

describe("Шапка после входа почтой и паролем", () => {
  beforeEach(ownClientAddress);

  it("шапка показывает вход сразу после входа, без перезагрузки", () => {
    const email = uniqueEmail();
    cy.visit("/register");
    cy.get('input[name="name"]').type("Шапка");
    cy.get('input[name="email"]').type(email);
    cy.get('input[name="password"]').type(PASSWORD, { log: false });
    hydrated('form button[type="submit"]').click();
    cy.location("pathname", { timeout: 60000 }).should("eq", "/login");

    // Сессии ещё нет — иначе проверка ниже ничего не стоила бы.
    signedOutHeader();

    cy.get('input[name="email"]').type(email);
    cy.get('input[name="password"]').type(PASSWORD, { log: false });
    hydrated('form button[type="submit"]').click();
    cy.location("pathname", { timeout: 30000 }).should("eq", "/profile");

    // Тот же документ, ни одного cy.visit(): шапка обязана обновиться сама.
    signedInHeader();

    // Мягкая навигация по ссылкам не должна сбрасывать шапку обратно.
    cy.contains("nav a", "Таймер").click();
    cy.location("pathname", { timeout: 30000 }).should("eq", "/timer");
    signedInHeader();
  });

  it("неверный пароль — сообщение без перезагрузки, шапка не входит", () => {
    const email = uniqueEmail();
    cy.visit("/login");
    cy.get('input[name="email"]').type(email);
    cy.get('input[name="password"]').type("wrong-password", { log: false });
    hydrated('form button[type="submit"]').click();

    cy.contains('[role="alert"]', "Неверный email или пароль").should("be.visible");
    cy.location("pathname").should("eq", "/login");
    signedOutHeader();
  });
});

// Спека — модуль: иначе её верхний уровень сливается с другими спеками в один
// глобальный файл, и проверка типов (cypress/tsconfig.json) ругается на одноимённые
// PASSWORD/uniqueEmail/hydrated из соседних спек (#229).
export {};
