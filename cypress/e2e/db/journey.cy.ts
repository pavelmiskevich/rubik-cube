/**
 * Приёмочный сценарий с настоящей базой: путь человека от первого урока без
 * входа до статистики в аккаунте.
 *
 * Уроки без входа → регистрация → вход → прогресс переехал в аккаунт (#52) →
 * сборки на таймере сохранились → /stats их показывает, Ao5 совпадает с
 * расчётом по правилам WCA → сборка с урока помечена уроком и видна в выборе
 * (#83) → выход, ещё шаг без входа, повторный вход — ничего не задвоилось.
 *
 * Нужны база с миграциями и сервер с DATABASE_URL и AUTH_SECRET — набор
 * запускается `npm run test:e2e:db` или `npm run test:e2e:ci`. Что лежит в
 * базе, сценарий читает задачей `db:user` из cypress.config.ts: сохранённое
 * время в миллисекундах, урок у сборки и число строк интерфейс не показывает.
 */
import type { UserSnapshot } from "../../../cypress.config";

const LOCAL_PROGRESS_KEY = "rubik:lesson-progress:v1";
const PASSWORD = "e2e-password-1";

/** Время как на экране: секунды с сотыми, лишнее отбрасывается (`formatSolveTime`). */
function formatSeconds(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const centiseconds = Math.floor((ms % 1000) / 10);
  return `${seconds}.${String(centiseconds).padStart(2, "0")}`;
}

/**
 * Ao5 по правилам WCA, посчитанное здесь заново, а не взятое из statistics.ts:
 * последние пять попыток, каждая усечена до сотых (9f1), без лучшей и худшей,
 * среднее трёх округляется до сотых (9f1). Сборки e2e короче десяти минут,
 * поэтому секундная точность здесь не наступает.
 */
function ao5(timesMs: number[]): string {
  const recorded = timesMs
    .slice(-5)
    .map((ms) => Math.floor(ms / 10) * 10)
    .sort((a, b) => a - b);
  const mean = (recorded[1] + recorded[2] + recorded[3]) / 3;
  return formatSeconds(Math.round(mean / 10) * 10);
}

const snapshot = (email: string) =>
  cy.task<UserSnapshot>("db:user", email, { log: false });

/**
 * Дождаться, пока React подхватит разметку элемента. Форма входа до гидратации
 * отправилась бы мимо серверного действия, а клавиши таймера ушли бы в никуда.
 */
function hydrated(selector: string) {
  return cy
    .get(selector)
    .should(($el) => {
      expect(Object.keys($el[0]).some((key) => key.startsWith("__reactProps"))).to.eq(true);
    });
}

// Урок — по aria-current шага, как в lesson-progress.cy.ts.
const steps = () => cy.get("ol > li > button");
const currentStep = () => cy.get('button[aria-current="step"]');

function openLesson(slug: string) {
  cy.visit(`/learn/${slug}`);
  cy.get("canvas").should("exist");
}

/**
 * Регистрация — со своего адреса клиента: регистрации ограничены пятью на
 * адрес за 15 минут, и без этого повторные прогоны набора с базой упирались
 * бы в общий счётчик `register:unknown` (#229, образец — ownClientAddress
 * в logout.cy.ts). Перехватываем именно POST регистрации, а не весь трафик:
 * глобальный прогон через cy.intercept замедляет загрузку dev-ассетов, и
 * проверка подписей на /stats (#123) может не дождаться метки, которая
 * появляется только после гидратации.
 */
function ownAddressForRegistration() {
  const ip = `203.0.113.${Cypress._.random(1, 254)}`;
  cy.intercept({ method: "POST", pathname: "/register" }, (req) => {
    req.headers["x-forwarded-for"] = ip;
  });
}

function playToEnd() {
  cy.contains("button", "Шаг вперёд").then(($button) => {
    if ($button.is(":disabled")) return;
    cy.wrap($button).click();
    playToEnd();
  });
}

const timer = () => cy.get('[data-testid="timer"]');

/**
 * Таймер слушает клавиши с эффекта, а не с гидратации: разметка может уже
 * ожить, а обработчика на window ещё нет, и первое нажатие пропадёт. Скрамбл
 * появляется из эффекта соседнего компонента того же коммита — когда он на
 * экране, клавиши таймера уже слушаются (так же ждёт timer.cy.ts).
 */
function timerReady() {
  cy.get('[data-testid="scramble"]').should("not.have.text", "Генерация...");
  timer().should("have.attr", "data-state", "IDLE");
}

/**
 * Одна сборка клавиатурой: удержать пробел, отпустить, выждать, нажать. Ждём
 * ответа серверного действия saveSolve: без него переход на /stats обогнал бы
 * запись.
 *
 * Клавиши — на document, а не на body, как в timer.cy.ts: с историей из
 * базы страница длиннее экрана, и центр body, куда Cypress целит событие,
 * оказывается под шапкой. Таймер слушает window, и событие с document до него
 * всплывает.
 */
function solveOnce(holdMs: number) {
  cy.document().trigger("keydown", { code: "Space" });
  timer().should("have.attr", "data-state", "READY");
  cy.document().trigger("keyup", { code: "Space" });
  timer().should("have.attr", "data-state", "RUNNING");
  cy.wait(holdMs);
  cy.document().trigger("keydown", { code: "Space" });
  timer().should("have.attr", "data-state", "STOPPED");
  cy.wait("@saveSolve").its("response.statusCode").should("eq", 200);
  cy.document().trigger("keyup", { code: "Space" });
  timer().should("have.attr", "data-state", "IDLE");
  timer().find('[role="alert"]').should("not.exist");
}

/**
 * Правка последней сборки на таймере (#122). Серверное действие уходит тем же
 * POST /timer, что и saveSolve, поэтому ответа ждём по той же метке — иначе
 * следующий solveOnce принял бы этот ответ за свой.
 */
function editLast(name: "+2" | "DNF" | "Удалить") {
  cy.contains('[data-testid="last-solve"] button', name).should("be.enabled").click();
  cy.wait("@saveSolve").its("response.statusCode").should("eq", 200);
}

function signIn(email: string) {
  cy.visit("/login");
  cy.get('input[name="email"]').type(email);
  cy.get('input[name="password"]').type(PASSWORD, { log: false });
  hydrated('form button[type="submit"]').click();
  cy.location("pathname").should("eq", "/profile");
  cy.contains("h1", "Профиль").should("be.visible");
  // Прогресс без входа переехал в аккаунт, и локальная копия удалена.
  cy.window().should((win) => {
    expect(win.localStorage.getItem(LOCAL_PROGRESS_KEY)).to.eq(null);
  });
}

describe("Путь человека с базой", () => {
  it("от уроков без входа до статистики в аккаунте, без задвоений", () => {
    const email = `e2e-${Date.now()}-${Cypress._.random(1e6)}@example.test`;
    ownAddressForRegistration();
    cy.intercept({ method: "POST", pathname: "/timer" }).as("saveSolve");

    cy.log("**Уроки без входа**");
    // Урок, открывающий скоростной блок, пройден до конца.
    openLesson("last-layer-permutation");
    steps().last().click();
    playToEnd();
    cy.get('[data-testid="lesson-completed"]').should("be.visible");
    // В кресте остановились на втором шаге.
    openLesson("cross");
    steps().eq(1).click();
    currentStep().should("contain.text", "2.");
    cy.window().then((win) => {
      expect(win.localStorage.getItem(LOCAL_PROGRESS_KEY)).to.be.a("string");
    });

    cy.log("**Регистрация**");
    cy.visit("/register");
    cy.get('input[name="name"]').type("Сквозной тест");
    cy.get('input[name="email"]').type(email);
    cy.get('input[name="password"]').type(PASSWORD, { log: false });
    hydrated('form button[type="submit"]').click();
    cy.location("pathname").should("eq", "/login");
    cy.location("search").should("eq", "?registered=true");
    cy.contains("Регистрация успешна").should("be.visible");
    snapshot(email).its("users").should("eq", 1);

    cy.log("**Вход — прогресс переехал в аккаунт**");
    signIn(email);
    cy.visit("/learn");
    cy.get('[data-testid="lesson-progress-cross"]').should("contain.text", "шаге 2");
    cy.get('[data-testid="lesson-progress-last-layer-permutation"]').should(
      "contain.text",
      "Пройден"
    );
    // Скоростной блок открыт по прогрессу из базы, а не из браузера.
    cy.get('[data-testid="course-locked"]').should("not.exist");
    snapshot(email).then(({ progress }) => {
      expect(progress).to.have.length(2);
      expect(progress.find((row) => row.lessonSlug === "cross")).to.include({
        stepIndex: 1,
        completed: false,
      });
      expect(progress.find((row) => row.lessonSlug === "last-layer-permutation")).to.include({
        completed: true,
      });
    });

    cy.log("**Пять сборок на таймере**");
    cy.visit("/timer");
    timerReady();
    cy.contains("Результаты сохраняются только для вошедших").should("not.exist");
    for (const holdMs of [300, 700, 500, 900, 400]) solveOnce(holdMs);
    cy.get('[data-testid="solve-list"] li').should("have.length", 5);

    cy.log("**Шестая сборка: +2 → DNF → снять → удалить**");
    solveOnce(350);
    const newest = () => cy.get('[data-testid="solve-list"] li').first();
    const stored = () => snapshot(email).then(({ solves }) => solves[solves.length - 1]);

    editLast("+2");
    newest().should("contain.text", "+2");
    stored().should("include", { isPlusTwo: true, isDNF: false });

    editLast("DNF");
    newest().should("contain.text", "DNF");
    stored().should("include", { isPlusTwo: false, isDNF: true });

    editLast("DNF");
    newest().should("not.contain.text", "DNF");
    stored().should("include", { isPlusTwo: false, isDNF: false });

    editLast("Удалить");
    cy.get('[data-testid="solve-list"] li').should("have.length", 5);
    cy.get('[data-testid="last-solve"] [role="alert"]').should("not.exist");

    cy.log("**/stats: сборки из базы и Ao5**");
    cy.visit("/stats");
    cy.get('[data-testid="solve-list"] li').should("have.length", 5);
    // Подписи сборок — клиентские: SolveList печатает их только после
    // гидратации, и цикл ниже без этого ожидания читал бы пустой SSR-текст
    // (гонка, которую `next dev` выигрывал не на каждом прогоне).
    cy.get('[data-testid="solve-list"] li time').should(($times) => {
      $times.each((_, el) => {
        expect(el.textContent, "подписка сборки").not.to.eq("");
      });
    });
    snapshot(email).then(({ solves, trainingSessions }) => {
      expect(trainingSessions).to.eq(1);
      expect(solves).to.have.length(5);
      expect(solves.every((solve) => solve.lessonSlug === null), "свободные сборки").to.eq(true);
      const times = solves.map((solve) => solve.timeMs);
      cy.get('[data-testid="ao5"]').should("have.text", ao5(times));
      cy.get('[data-testid="best"]').should("have.text", formatSeconds(Math.min(...times)));
      cy.get('[data-testid="total"]').should("have.text", "5");
      // Список — свежие сверху, время как в базе, подпись — момент сборки (#123).
      cy.get('[data-testid="solve-list"] li').each(($item, index) => {
        const solve = solves[solves.length - 1 - index];
        expect($item.find("time").attr("datetime")).to.eq(
          new Date(solve.createdAtMs).toISOString()
        );
        expect($item.find("time").text()).to.match(/^(сегодня|вчера), \d{2}:\d{2}$/);
        expect($item.text()).to.contain(formatSeconds(solve.timeMs));
      });
    });
    // Урока ни у одной сборки нет — выбора урока нет.
    cy.get('[data-testid="lesson-filter"]').should("not.exist");

    cy.log("**Сборка с урока**");
    openLesson("paired-layers");
    cy.contains("Этот урок пока закрыт").should("not.exist");
    hydrated('[data-testid="practice-timer-link"]').click();
    cy.location("pathname").should("eq", "/timer");
    cy.location("search").should("eq", "?lesson=paired-layers");
    cy.get('[data-testid="practice-lesson"]').should("have.text", "Первые два слоя парами");
    timerReady();
    // История из базы подхватилась и здесь.
    cy.get('[data-testid="solve-list"] li').should("have.length", 5);
    solveOnce(600);
    cy.get('[data-testid="solve-list"] li').should("have.length", 6);

    cy.visit("/stats");
    cy.get('[data-testid="solve-list"] li').should("have.length", 6);
    cy.contains('[data-testid="lesson-filter"] a', "Все сборки").should(
      "have.attr",
      "aria-current",
      "true"
    );
    snapshot(email).then(({ solves }) => {
      expect(solves).to.have.length(6);
      expect(solves[5].lessonSlug).to.eq("paired-layers");
      expect(solves.slice(0, 5).every((solve) => solve.lessonSlug === null)).to.eq(true);
      // Ao5 всех сборок — по пяти последним, включая сборку с урока.
      cy.get('[data-testid="ao5"]').should("have.text", ao5(solves.map((solve) => solve.timeMs)));
    });
    cy.contains('[data-testid="lesson-filter"] a', "Первые два слоя парами").click();
    cy.location("search").should("eq", "?lesson=paired-layers");
    cy.get('[data-testid="solve-list"] li').should("have.length", 1);
    cy.get('[data-testid="ao5"]').should("have.text", "ещё 4 до Ao5");
    // Сводка — по тому же фильтру урока.
    cy.get('[data-testid="total"]').should("have.text", "1");

    cy.log("**Выход и ещё шаг без входа**");
    cy.visit("/profile");
    hydrated('main button:contains("Выйти")').click();
    cy.location("pathname").should("eq", "/");
    cy.visit("/stats");
    cy.contains("Статистика появится после входа").should("be.visible");
    openLesson("cross");
    // Без входа прогресс аккаунта не виден: урок с первого шага.
    currentStep().should("contain.text", "1.");
    steps().eq(2).click();
    currentStep().should("contain.text", "3.");

    cy.log("**Повторный вход — ничего не задвоилось**");
    signIn(email);
    cy.visit("/learn");
    cy.get('[data-testid="lesson-progress-cross"]').should("contain.text", "шаге 3");
    cy.get('[data-testid="lesson-progress-last-layer-permutation"]').should(
      "contain.text",
      "Пройден"
    );
    cy.visit("/stats");
    cy.get('[data-testid="solve-list"] li').should("have.length", 6);
    snapshot(email).then(({ users, trainingSessions, solves, progress }) => {
      expect(users, "пользователей").to.eq(1);
      expect(trainingSessions, "тренировочных сессий").to.eq(1);
      expect(solves, "сборок").to.have.length(6);
      expect(progress, "строк прогресса").to.have.length(2);
      expect(progress.find((row) => row.lessonSlug === "cross")).to.include({
        stepIndex: 2,
        completed: false,
      });
    });

    cy.log("**Правки на /stats: штрафы меняют Ao5, удаление обновляет фильтр**");
    const statsRows = () => cy.get('[data-testid="solve-list"] li');
    const editStatsRow = (index: number, label: RegExp) =>
      statsRows().eq(index).contains("button", label).should("be.enabled").click();

    editStatsRow(0, /^\+2$/);
    statsRows().first().contains("button", /^\+2$/).should("have.attr", "aria-pressed", "true");
    stored().should("include", { isPlusTwo: true, isDNF: false });

    editStatsRow(0, /^DNF$/);
    statsRows().first().contains("button", /^DNF$/).should("have.attr", "aria-pressed", "true");
    stored().should("include", { isPlusTwo: false, isDNF: true });

    editStatsRow(1, /^DNF$/);
    cy.get('[data-testid="ao5"]').should("have.text", "DNF");
    editStatsRow(1, /^DNF$/);
    cy.get('[data-testid="ao5"]').should("not.have.text", "DNF");

    cy.contains('[data-testid="lesson-filter"] a', "Первые два слоя парами").click();
    statsRows().should("have.length", 1);
    editStatsRow(0, /^Удалить$/);
    statsRows().should("have.length", 5);
    cy.get('[data-testid="total"]').should("have.text", "5");
    cy.get('[data-testid="lesson-filter"]').should("not.exist");
  });
});
