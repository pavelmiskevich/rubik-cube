/**
 * Лимит входа по паролю (#101) на живом сервере с базой.
 *
 * Главное — что лимит нельзя обойти прямым запросом на адрес входа
 * библиотеки, мимо формы: раньше он стоял только в форме. Пять неудач на
 * пару «адрес + email» — дальше отказ с кодом rate_limited и на прямом адресе,
 * и в форме; другая почта с того же адреса при этом входит.
 *
 * Счётчики живут в памяти сервера до конца прогона, а упавший тест Cypress
 * перезапускает (retries), поэтому почту и адрес клиента каждый тест получает
 * в beforeEach — он выполняется и при повторе. Константы уровня модуля
 * переносили бы на повтор уже заблокированную пару, и повтор падал бы
 * детерминированно (#229). Каждый тест регистрирует своих пользователей и сам
 * наполняет свой счётчик: проходит в изоляции и не зависит от побочных
 * эффектов соседей.
 *
 * Адрес клиента задаётся заголовком X-Forwarded-For, как его ставит прокси на
 * проде. Без него сервер видит у запросов Cypress и у браузера разные адреса
 * (127.0.0.1 и ::1) — для ограничителя это два разных человека, и сценарий
 * проверял бы не правило, а устройство тестового стенда. Свой адрес на тест —
 * ещё и чтобы регистрации (пять на адрес за 15 минут) не шли через общий
 * `register:unknown`, как это ломало повторные прогоны (#229, образец —
 * ownClientAddress в logout.cy.ts).
 */
const PASSWORD = "e2e-password-1";

const uniqueEmail = (prefix: string) =>
  `${prefix}-${Date.now()}-${Cypress._.random(1e6)}@example.test`;

/** Пары текущего теста: обновляются в beforeEach, то есть и при retries. */
let clientIp = "";
let victim = "";
let neighbour = "";

beforeEach(() => {
  clientIp = `203.0.113.${Cypress._.random(1, 254)}`;
  victim = uniqueEmail("limit-victim");
  neighbour = uniqueEmail("limit-neighbour");
  // Все запросы браузера — с адреса теста, как за прокси.
  cy.intercept({ url: "/**" }, (req) => {
    req.headers["x-forwarded-for"] = clientIp;
  });
});

/** Кнопка формы, которую React уже подхватил: клик по голой разметке теряется. */
function hydrated(selector: string) {
  return cy.get(selector).should(($el) => {
    expect(Object.keys($el[0]).some((key) => key.startsWith("__reactProps"))).to.eq(true);
  });
}

function register(email: string) {
  cy.visit("/register");
  cy.get('input[name="name"]').type("Сосед");
  cy.get('input[name="email"]').type(email);
  cy.get('input[name="password"]').type(PASSWORD);
  hydrated('form button[type="submit"]').click();
  cy.location("search").should("eq", "?registered=true");
  cy.clearCookies();
}

/** Вход прямым запросом на адрес библиотеки, как это сделал бы скрипт подбора. */
function directLogin(email: string, password: string) {
  return cy.request("/api/auth/csrf").then(({ body }) =>
    cy.request({
      method: "POST",
      url: "/api/auth/callback/credentials",
      form: true,
      followRedirect: false,
      failOnStatusCode: false,
      headers: { "x-forwarded-for": clientIp },
      body: { csrfToken: body.csrfToken, email, password },
    })
  );
}

const locationOf = (response: Cypress.Response<unknown>) =>
  String(response.headers.location ?? response.redirectedToUrl ?? "");

/** Пять неудач прямым запросом — пара «адрес + почта» входит в лимит. */
function exhaustLoginLimit(email: string) {
  for (let i = 0; i < 5; i++) {
    directLogin(email, `wrong-${i}`).then((response) => {
      expect(locationOf(response)).to.contain("error=CredentialsSignin");
      expect(locationOf(response)).not.to.contain("rate_limited");
    });
  }
}

describe("Лимит входа по паролю", () => {
  it("прямой запрос мимо формы упирается в тот же лимит", () => {
    register(victim);
    exhaustLoginLimit(victim);

    // Шестая — отказ по лимиту, даже с верным паролем.
    directLogin(victim, PASSWORD).then((response) => {
      expect(locationOf(response)).to.contain("code=rate_limited");
    });
  });

  it("форма показывает «Слишком много попыток», а не «неверный пароль»", () => {
    register(victim);
    // Счётчик наполняет сам тест: вход через форму и прямые запросы видят
    // одну пару «адрес + почта», но зависеть от первого теста здесь нечему.
    exhaustLoginLimit(victim);

    cy.visit("/login");
    cy.get('input[name="email"]').type(victim);
    cy.get('input[name="password"]').type(PASSWORD);
    hydrated('form button[type="submit"]').click();

    cy.contains("Слишком много попыток").should("be.visible");
    cy.location("pathname").should("eq", "/login");
  });

  it("сосед за тем же адресом со своей почтой входит", () => {
    register(victim);
    register(neighbour);
    // Блокирует одну пару «адрес + почта» — вход соседней почты не ограничивает.
    exhaustLoginLimit(victim);

    cy.visit("/login");
    cy.get('input[name="email"]').type(neighbour);
    cy.get('input[name="password"]').type(PASSWORD);
    hydrated('form button[type="submit"]').click();

    cy.location("pathname").should("eq", "/profile");
  });
});

// Спека — модуль: иначе её верхний уровень сливается с другими спеками в один
// глобальный файл, и проверка типов (cypress/tsconfig.json) ругается на одноимённые
// PASSWORD/uniqueEmail/hydrated из соседних спек (#229).
export {};
