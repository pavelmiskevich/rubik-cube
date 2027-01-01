# Честный скрамблер (#130) — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Скрамблы на `/timer` — из равномерно случайного положения, решённого `shortSolver` и развёрнутого задом наперёд; тексты сайта соответствуют генератору.

**Architecture:** Чистый генератор живёт в `src/lib/cube/randomStateScrambler.ts` (там же, где решатель, — в основной бандл `/timer` он не попадает). Экран таймера получает скрамблы через Web Worker по образцу тройки `shortSolution.ts / shortSolver.worker.ts / useShortSolution.ts` из `components/solve/`. `TimerWorkspace` монтирует `SmartTimer` только после первого скрамбла — окно «замер без скрамбла» закрывается без правок машины состояний.

**Tech Stack:** TypeScript, React 19, Jest (ts-jest, jsdom), Cypress, Next.js 16 (Worker через `new Worker(new URL(..., import.meta.url))`).

**Spec:** `docs/superpowers/specs/2026-12-23-random-state-scramble-design.md`

## Global Constraints

- Ветка `feature/issue-130-random-state-scramble` от `main`; комментарии и UI-тексты на русском, как в репозитории.
- `src/lib/scrambler.ts` и его тесты (`src/lib/scrambler.test.ts`) — поведение `generateScramble()` не менять; трогается только шапка комментария.
- Защищённые файлы не трогать: `dragRotation.ts`, обработчики указателя `RubiksCube.tsx`, `statistics.ts`, машина состояний `SmartTimer.tsx` и `workspaceState.ts`.
- `STATE.md` в коммиты не класть (он грязный); строку «Скрамблер WCA» в нём отметить в теле PR.
- Тесты запускать из корня репозитория: `npx jest <путь> --silent`; Cypress-спеки вне `specPattern` — через `--config specPattern=...`; `--retries` не передавать.
- Каждый коммит — только файлы задачи; перед `git push` — gitleaks и греп diff на токены (вне плана, в цикле PR).

## Review Focus

- Браузер без worker или упавший поток: не вечная «Генерация...», а текст отказа и рабочая кнопка (Task 5, моки `failed`).
- Взвод таймера, пока скрамбла нет: таймера просто нет в DOM, первая сборка не запишется без скрамбла (Task 5, тест ворот).
- Сборка записывается со скрамблом, который собирали, а не со следующим: синхронное чтение `scrambleRef` в `SmartTimer` сохраняется при асинхронном генераторе (Task 5, обновлённые моки доказывают).
- «Новый скрамбл» во время расчёта: применяется ответ только последнего запроса (в юните под jsdom непроверяемо — `import.meta`; держится кодом хука и e2e-кликами Task 7; честная дыра покрытия).
- Зерно воспроизводит положение, а не нотацию: сравнение состояний, не строк (Task 2).

---

### Task 1: Равномерно случайное положение `randomCubeState`

**Files:**
- Create: `src/lib/cube/randomStateScrambler.ts`
- Test: `src/lib/cube/randomStateScrambler.test.ts`

**Interfaces:**
- Consumes: `CubeState`, `CORNER_COUNT`, `EDGE_COUNT` из `./state`; `solveShort` из `./shortSolver` (только тесты).
- Produces: `export function randomCubeState(random: () => number): CubeState` — Task 2 и одноимённый тест.

- [ ] **Step 1: Написать падающий тест** `src/lib/cube/randomStateScrambler.test.ts`

Файл начинается с импортов и зерновой функции — копия приватной `seeded` из `shortSolver.test.ts:40-46` (тесты друг у друга не импортируют):

```ts
import { randomCubeState } from "./randomStateScrambler";
import { isSolved } from "./predicates";
import { solveShort } from "./shortSolver";
import { getTables } from "./shortSolverTables";

function seeded(seed: number): () => number {
  let value = seed;
  return () => {
    value = (value * 1103515245 + 12345) % 2147483648;
    return value / 2147483648;
  };
}

beforeAll(() => {
  getTables();
});

describe("randomCubeState", () => {
  it("порождает только собираемые положения", () => {
    for (let seed = 1; seed <= 50; seed++) {
      expect(() => solveShort(randomCubeState(seeded(seed)))).not.toThrow();
    }
  });

  it("зерно задаёт положение однозначно", () => {
    expect(randomCubeState(seeded(7))).toEqual(randomCubeState(seeded(7)));
    expect(randomCubeState(seeded(7))).not.toEqual(randomCubeState(seeded(8)));
  });

  it("разные зерна дают перемешанный куб, а не собранный", () => {
    const states = Array.from({ length: 10 }, (_, i) => randomCubeState(seeded(100 + i)));
    expect(states.some((s) => isSolved(s))).toBe(false);
    const solvedPieces = (s: (typeof states)[number]) =>
      s.cornerPermutation.filter((p, i) => p === i).length +
      s.edgePermutation.filter((p, i) => p === i).length;
    expect(Math.max(...states.map(solvedPieces))).toBeLessThan(6);
  });
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npx jest src/lib/cube/randomStateScrambler --silent`
Expected: FAIL — модуль `./randomStateScrambler` не найден.

- [ ] **Step 3: Реализовать `randomCubeState`**

Создать `src/lib/cube/randomStateScrambler.ts` с шапкой: модуль рядом с решателем; в `scrambler.ts` его не пишем, иначе поиск и таблицы уедут в основной бандл `/timer` (правило из `src/components/solve/shortSolution.ts:16-17`). Перенести приватные `shuffle`, `parity` и тело `randomState` из `shortSolver.test.ts:58-87` дословно, переименовать `randomState` в экспортируемый `randomCubeState(random: () => number): CubeState`. `shuffle`, `parity` — приватные модуля.

- [ ] **Step 4: Тест проходит**

Run: `npx jest src/lib/cube/randomStateScrambler --silent`
Expected: PASS (3 теста).

- [ ] **Step 5: Коммит**

```bash
git add src/lib/cube/randomStateScrambler.ts src/lib/cube/randomStateScrambler.test.ts
git commit -m "feat(scrambler): равномерно случайное положение куба (#130)"
```

---

### Task 2: `generateRandomStateScramble` — решение решателя, развёрнутое задом наперёд

**Files:**
- Modify: `src/lib/cube/randomStateScrambler.ts`
- Test: `src/lib/cube/randomStateScrambler.test.ts` (дописать)

**Interfaces:**
- Consumes: `randomCubeState` (Task 1); `invertSequence`, `formatSequence` из `./moves`; `solveShort` из `./shortSolver`.
- Produces: `export function generateRandomStateScramble(random: () => number = Math.random): string` — Task 3 и тесты.

- [ ] **Step 1: Дописать падающие тесты** (второй `describe` в том же файле; к импортам дописать `generateRandomStateScramble` из `./randomStateScrambler`, `applyNotation`, `applySequence`, `MOVES` из `./moves`, `import * as shortSolverModule from "./shortSolver"`)

```ts
describe("generateRandomStateScramble", () => {
  const TOKEN = /^[UDLRFB]['2]?$/;

  it("выдаёт корректную нотацию из 12–30 ходов, длина гуляет", () => {
    const lengths = new Set<number>();
    for (let seed = 1; seed <= 100; seed++) {
      const tokens = generateRandomStateScramble(seeded(seed)).split(" ");
      tokens.forEach((t) => expect(t).toMatch(TOKEN));
      expect(tokens.length).toBeGreaterThanOrEqual(12);
      expect(tokens.length).toBeLessThanOrEqual(30);
      lengths.add(tokens.length);
    }
    expect(lengths.size).toBeGreaterThan(1);
  });

  it("скрамбл ведёт в положение, которое решает решатель", () => {
    for (let seed = 1; seed <= 20; seed++) {
      // Положение после скрамбла, применённого к собранному кубу.
      const state = applyNotation(generateRandomStateScramble(seeded(seed)));
      expect(isSolved(applySequence(solveShort(state), state))).toBe(true);
    }
  });

  it("зерно воспроизводит положение, даже если нотация различилась", () => {
    const a = applyNotation(generateRandomStateScramble(seeded(42)));
    const b = applyNotation(generateRandomStateScramble(seeded(42)));
    expect(a).toEqual(b);
  });

  it("выпавший собранный куб перерисовывается, а не выдаёт пустую строку", () => {
    const spy = jest.spyOn(shortSolverModule, "solveShort");
    let calls = 0;
    spy.mockImplementation(() => (++calls === 1 ? [] : [MOVES[0]]));
    try {
      const scramble = generateRandomStateScramble(seeded(9));
      expect(scramble.split(" ").length).toBeGreaterThanOrEqual(1);
      expect(calls).toBe(2);
    } finally {
      spy.mockRestore();
    }
  });
});
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `npx jest src/lib/cube/randomStateScrambler --silent`
Expected: FAIL — `generateRandomStateScramble` не экспортируется.

- [ ] **Step 3: Реализовать**

```ts
export function generateRandomStateScramble(random: () => number = Math.random): string
```

Цикл: `const solution = solveShort(randomCubeState(random))`; пустое решение (собранный куб, шанс 1 из 4,3·10¹⁹) — перерисовать; иначе `formatSequence(invertSequence(solution))`. В шапке модуля — абзац про воспроизводимость: зерно гарантирует положение, а не нотацию, потому что `solveShort` ограничен временем.

- [ ] **Step 4: Тесты проходят**

Run: `npx jest src/lib/cube/randomStateScrambler --silent`
Expected: PASS (весь файл; ~2–4 с из-за решателя и таблиц).

- [ ] **Step 5: Регресс движка и коммит**

Run: `npx jest src/lib/cube src/lib/scrambler --silent`
Expected: PASS (тесты решателя не задеты).

```bash
git add src/lib/cube/randomStateScrambler.ts src/lib/cube/randomStateScrambler.test.ts
git commit -m "feat(scrambler): скрамбл из случайного положения через shortSolver (#130)"
```

---

### Task 3: Протокол экрана и ответ потока `answerScramble`

**Files:**
- Create: `src/components/timer/scramble.ts`
- Create: `src/components/timer/answerScramble.ts`
- Test: `src/components/timer/answerScramble.test.ts`

**Interfaces:**
- Consumes: `generateRandomStateScramble` (Task 2); `tablesReady` из `@/lib/cube/shortSolverTables`; `performance.now`.
- Produces (в `scramble.ts`, без импорта решателя — файл читает страница):

```ts
export interface ScrambleRequest {
  /** Номер запроса: ответ на устаревший запрос экран отбрасывает. */
  id: number;
}
export type ScrambleResponse =
  | { id: number; kind: "done"; notation: string; ms: number; builtTables: boolean }
  | { id: number; kind: "failed" };
```

  `export function answerScramble(request: ScrambleRequest, now?: () => number): ScrambleResponse` — Task 4.

- [ ] **Step 1: Написать падающий тест** `src/components/timer/answerScramble.test.ts`

```ts
jest.mock("@/lib/cube/randomStateScrambler", () => ({ generateRandomStateScramble: jest.fn() }));

import { generateRandomStateScramble } from "@/lib/cube/randomStateScrambler";
import { answerScramble } from "./answerScramble";

const generateMock = jest.mocked(generateRandomStateScramble);

describe("answerScramble", () => {
  it("отвечает done с нотацией и эхом id", () => {
    generateMock.mockReturnValue("R U' F2");
    const response = answerScramble({ id: 7 });
    expect(response).toMatchObject({ id: 7, kind: "done", notation: "R U' F2" });
  });

  it("исключение генератора — ответ failed, поток жив", () => {
    generateMock.mockImplementation(() => {
      throw new Error("сбой поиска");
    });
    expect(answerScramble({ id: 3 })).toEqual({ id: 3, kind: "failed" });
  });
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npx jest src/components/timer/answerScramble --silent`
Expected: FAIL — модули не существует.

- [ ] **Step 3: Реализовать `scramble.ts` и `answerScramble.ts`**

`scramble.ts` — типы выше + шапка по образцу `shortSolution.ts` (обмен чистыми функциями; файл решателя не импортирует — код поиска нужен только потоку). `answerScramble.ts` — зеркало `answerShortSolve.ts`: `builtTables = !tablesReady()`; `start = now()`; в `try` — `notation = generateRandomStateScramble()`, ответ `done` с `ms = now() - start`; в `catch` — `{ id, kind: "failed" }`.

- [ ] **Step 4: Тест проходит**

Run: `npx jest src/components/timer/answerScramble --silent`
Expected: PASS (2 теста).

- [ ] **Step 5: Коммит**

```bash
git add src/components/timer/scramble.ts src/components/timer/answerScramble.ts src/components/timer/answerScramble.test.ts
git commit -m "feat(timer): протокол и ответ фонового потока скрамблов (#130)"
```

---

### Task 4: Поток `scramble.worker.ts` и хук `useScramble`

**Files:**
- Create: `src/components/timer/scramble.worker.ts`
- Create: `src/components/timer/useScramble.ts`

**Interfaces:**
- Consumes: `ScrambleRequest`/`ScrambleResponse` из `./scramble`; `answerScramble` (Task 3).
- Produces: `export function useScramble(refreshToken: number): { scramble: string; failed: boolean; regenerate: () => void }` — Task 5 (там мокюют модуль `./useScramble` целиком: под Jest хук не грузится из-за `import.meta`, прецедент — `SolveWorkspace.test.tsx:10-12,23`).

- [ ] **Step 1: Реализовать `scramble.worker.ts`**

Дословное зеркало `shortSolver.worker.ts` (шапка «почтальона», типы `ScrambleRequest`/`ScrambleResponse`, `scope.onmessage = (event) => scope.postMessage(answerScramble(event.data))`).

- [ ] **Step 2: Реализовать `useScramble.ts`**

Образец — `useShortSolution.ts`, отличия в интерфейсе задачи:

- Состояние хука: `{ scramble: string; failed: boolean }`, initially `{ scramble: "", failed: false }`.
- Поток: `new Worker(new URL("./scramble.worker.ts", import.meta.url))` создаётся в первом эффекте и живёт до размонтирования; cleanup — `terminate()` и `channel.current = null` (как `useShortSolution.ts:74-80`).
- `regenerate()` — стабильный колбэк: `id = channel.nextId++`, запоминается как `channel.lastId`, `postMessage({ id })`.
- `onmessage`: ответ с `event.data.id !== channel.lastId` — отбросить (у скрамбла нет ключа положения, порядок — по номеру запроса); `done` → `setResult({ scramble: notation, failed: false })`; `failed` → оставить прежний `scramble`, включить `failed`.
- `onerror` (поток не загрузился или упал) → как ответ `failed`.
- Эффект на `[refreshToken]`: пропустить первый рендер (ref на значение), иначе `regenerate()`. При монтировании — один `regenerate()`.
- Шапка: почему worker (таблицы ищет 0,3 с, вкладка не замирает), почему нет синхронного отката (решатель затащился бы в основной бандл), браузер без worker получает `failed` — текст отказа и кнопку рисует `ScrambleDisplay`.

- [ ] **Step 3: Сборка собирает чанк потока**

Run: `npx tsc --noEmit`
Expected: 0 ошибок (старые ошибки из `.next/dev/types` — ложные, перезаписывает build).

Run: `npm run build`
Expected: сборка зелёная; в выводе — отдельный worker-чанк (`static/media/*worker*…` рядом с чанком `/solve`).

- [ ] **Step 4: Коммит**

```bash
git add src/components/timer/scramble.worker.ts src/components/timer/useScramble.ts
git commit -m "feat(timer): генерация скрамблов в фоновом потоке (#130)"
```

---

### Task 5: `ScrambleDisplay` через хук и ворота таймера

**Files:**
- Modify: `src/components/timer/ScrambleDisplay.tsx`
- Modify: `src/components/timer/TimerWorkspace.tsx:81-91`
- Modify: `src/components/timer/TimerWorkspace.test.tsx:16-116`
- Create: `src/components/timer/ScrambleDisplay.test.tsx`

**Interfaces:**
- Consumes: `useScramble` (Task 4, сигнатура из его Interfaces).
- Produces: `ScrambleDisplay` — пропсы `onChange`/`refreshToken` без изменений; на экране — `data-testid="scramble"` (текст «Генерация...» / «Скрамбл не получился — нажмите «Новый скрамбл»» / нотация) и `data-testid="new-scramble"`; `TimerWorkspace` — `data-testid="timer-waiting"` (заглушка до первого скрамбла) и `data-testid="timer"` (уже из `SmartTimer`).

- [ ] **Step 1: Переписать мок в `TimerWorkspace.test.tsx` (красный)**

Заменить мок генератора на мок хука: удалить импорт `generateScramble` (строка 20), `jest.mock("@/lib/scrambler", …)` (строка 27), `generateScrambleMock` (строка 32) и три строки `beforeEach` (40-42: `let issued` / `mockReset` / `mockImplementation`). На их место — фабрика со счётчиком внутри замыкания (снаружи фабрику переменные `ts-jest` запрещают):

```ts
jest.mock("./useScramble", () => {
  const React = require("react");
  let issued = 0;
  let mode: "ready" | "pending" = "ready";
  return {
    __reset: () => {
      issued = 0;
      mode = "ready";
    },
    __setMode: (next: "ready" | "pending") => {
      mode = next;
    },
    __issued: () => issued,
    useScramble: (refreshToken: number) => {
      if (mode === "pending") return { scramble: "", failed: false, regenerate: () => {} };
      const [n, setN] = React.useState(() => ++issued);
      const lastRefresh = React.useRef(refreshToken);
      React.useEffect(() => {
        if (lastRefresh.current !== refreshToken) {
          lastRefresh.current = refreshToken;
          setN(() => ++issued);
        }
      }, [refreshToken]);
      const regenerate = React.useCallback(() => setN(() => ++issued), []);
      return { scramble: `скрамбл-${n}`, failed: false, regenerate };
    },
  };
});
```

Ниже импортов — доступ к сервисным полям мока:

```ts
import * as useScrambleModule from "./useScramble";
const mockScramble = useScrambleModule as unknown as {
  __reset(): void;
  __setMode(mode: "ready" | "pending"): void;
  __issued(): number;
};
```

В `beforeEach` (строки 40-42) — `mockScramble.__reset();`. Строка 113: `expect(generateScrambleMock).toHaveBeenCalledTimes(2)` → `expect(mockScramble.__issued()).toBe(2)`. Поведение прежние: «скрамбл-1» при монтировании, «+1» на смену `refreshToken` и на `regenerate()`; проверки `scramble()` (строки 57, 72-86, 93-94) не меняются.

- [ ] **Step 2: Добавить красные тесты ворот и отказа**

`TimerWorkspace.test.tsx` — новый `describe("TimerWorkspace: ворота до первого скрамбла")`: `mockScramble.__setMode("pending")` (мок тогда возвращает пустой скрамбл) → `render(<TimerWorkspace canSave />)` → `screen.queryByTestId("timer")` — `null`, `screen.getByTestId("timer-waiting")` — есть. `afterEach` не нужен: `beforeEach` зовёт `__reset()`, он же возвращает режим `ready`.

`ScrambleDisplay.test.tsx` (создать, `@jest-environment jsdom`) — мок той же фабрики, но с мутабельным состоянием вместо счётчика:

```ts
jest.mock("./useScramble", () => {
  const state = { scramble: "", failed: false };
  const regenerate = jest.fn();
  return { __state: state, __regenerate: regenerate, useScramble: () => ({ ...state, regenerate }) };
});
```

Тесты (`beforeEach` — сброс `__state` и `__regenerate.mockClear()`): пустое состояние → в `data-testid="scramble"` текст `Генерация...`, `onChange` не вызван; `__state.scramble = "R U R'"` → нотация показана, `onChange` вызван с ней ровно раз; `failed: true` при `scramble: "R U R'"` → текст «Скрамбл не получился — нажмите «Новый скрамбл»», кнопка `new-scramble` в DOM; клик по кнопке → `__regenerate` вызван.

Run: `npx jest src/components/timer --silent`
Expected: FAIL (нет `timer-waiting`, нет текста отказа, `ScrambleDisplay` ещё зовёт `generateScramble`).

- [ ] **Step 3: Переписать `ScrambleDisplay.tsx`**

Убрать импорт `generateScramble`; тело: `const { scramble, failed, regenerate } = useScramble(refreshToken ?? 0);`; `useEffect` на `[scramble]` вызывает `onChange?.(scramble)` при непустом `scramble` (скрамбл приходит из потока, не в тике рендера — комментарий о гидрации остаётся и обновляется). Содержимое `data-testid="scramble"`: `failed ? "Скрамбл не получился — нажмите «Новый скрамбл»" : scramble || "Генерация..."`. Кнопка — `onClick={regenerate}`. Остальная разметка (aria, testid, классы) без изменений.

- [ ] **Step 4: Ворота в `TimerWorkspace.tsx`**

Скрамбл уже лежит в состоянии экрана (строка 36, `onChange={setScramble}` строка 81), поэтому ворота — условный рендер: `<SmartTimer/>` (строки 83-91) рендерится при `scramble !== ""`, иначе `<p data-testid="timer-waiting" className="text-center text-muted">Таймер включится, как только появится скрамбл</p>`. Комментарий у ворот: обработчик клавиш живёт в `SmartTimer`, поэтому до первого скрамбла его просто нет — замер без скрамбла записан быть не может; машина состояний не тронута.

- [ ] **Step 5: Тесты проходят, регресс таймера зелёный**

Run: `npx jest src/components/timer --silent`
Expected: PASS (все наборы таймера, включая обновлённые «скрамбл и урок на момент сохранения»).

Run: `npx jest src/components --silent`
Expected: PASS.

- [ ] **Step 6: Коммит**

```bash
git add src/components/timer
git commit -m "feat(timer): скрамблы из потока, таймер только со скрамблом (#130)"
```

---

### Task 6: Тексты — убрать ложь, закрепить правду

**Files:**
- Modify: `src/app/page.tsx:9,36`
- Modify: `src/lib/scrambler.ts:1-8`
- Modify: `cypress/e2e/solve.cy.ts:36`

**Interfaces:**
- Consumes: ничего.
- Produces: финальные строки текстов (ниже, дословно).

- [ ] **Step 1: Заменить строки**

`src/app/page.tsx` строка 9:

```
text: "Случайное положение — как на официальных стартах. Движений ровно столько, сколько нужно на сборку.",
```

строка 36 (текст абзаца целиком):

```
Скрамблы по правилам WCA, таймер и 3D-тренажёр — тренировка в браузере, сборки сохраняются в аккаунт.
```

Шапка `src/lib/scrambler.ts` — английский комментарий-оправдание «not a WCA competition scrambler» заменить на: учебный генератор случайных ходов (нотация и правила избыточности — те же, что на стартах); честный random-state живёт в `src/lib/cube/randomStateScrambler.ts`, его выдаёт экран таймера. Комментарий и `cypress/e2e/solve.cy.ts:36`: «/** Двадцать ходов по правилам WCA: … */» → «/** Учебные двадцать ходов: ни одна грань не повторяется подряд. */». Константу `SCRAMBLE` (строка 37) не трогать.

- [ ] **Step 2: Проверить, что ложь не осталась**

Run: `npx rg -n "Двадцать движений|на одной странице|Двадцать ходов по правилам" src cypress README.md`
Expected: пустой вывод (`docs/` и `ideas/` вне поиска — они исторические).

- [ ] **Step 3: Статика зелёная**

Run: `npx tsc --noEmit && npm run lint`
Expected: 0 ошибок.

- [ ] **Step 4: Коммит**

```bash
git add src/app/page.tsx src/lib/scrambler.ts cypress/e2e/solve.cy.ts
git commit -m "docs(ui): тексты про скрамблы соответствуют генератору (#130)"
```

---

### Task 7: Контракт e2e и полная проверка

**Files:**
- Modify: `cypress/e2e/timer.cy.ts:34`

**Interfaces:**
- Consumes: всё предыдущее.
- Produces: зелёные e2e в обоих режимах.

- [ ] **Step 1: Ослабить регулярку длины**

```ts
expect(next).to.match(/^[UDLRFB]['2]?( [UDLRFB]['2]?){11,29}$/);
```

Таймауты менять не нужно: `cypress.config.ts:90-91` уже даёт `defaultCommandTimeout: 10000` и `retries: { runMode: 2 }` — холодная компиляция worker-чанка на `next dev` в них укладывается (проверить прогоном ниже).

- [ ] **Step 2: Прогнать затронутые спеки на dev-сервере**

Запуск: dev-сервер (`npm run dev`, дождаться 200 на `/timer`), затем
`npx cypress run --spec cypress/e2e/timer.cy.ts,cypress/e2e/accessibility.cy.ts`
Expected: обе PASS — worker поднимается на dev, «Генерация...» сменяется скрамблом 12–30 ходов.

- [ ] **Step 3: Стоячая сборка и worker-путь на ней**

`npm run build` → `npm start` (или `test:e2e:ci`, как в CI) → та же команда Cypress.
Expected: PASS — worker-чанк отдаётся на standalone.

- [ ] **Step 4: Полные прогоны**

Run: `npx jest --silent` → Expected: все наборы зелёные (ожидаемо ~65 наборов).
Run: `npm run test:e2e` → Expected: «All specs passed!».

- [ ] **Step 5: Коммит**

```bash
git add cypress/e2e/timer.cy.ts
git commit -m "test(e2e): скрамбл переменной длины 12–30 ходов (#130)"
```

---

## Что после плана (вне задач)

Pre-push gate (gitleaks + греп), push, PR «Closes #130» по шаблону репозитория с реальными прогонами A/B, метка источника, строка в трекер; в теле PR — напоминание обновить строку «Скрамблер WCA» в `STATE.md` при его ближайшей правке.
