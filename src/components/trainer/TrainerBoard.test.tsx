/**
 * @jest-environment jsdom
 */

/*
  Кнопки поворотов на тренажёре (#129): куб без мыши. Заменён только 3D-куб —
  WebGL в jsdom нет; подмена пишет каждый rotateSlice в журнал, как это делает
  LessonPlayer.test.tsx с кубом урока. Проверяется связка «подпись кнопки →
  ход в нотации → срез в кубе», то, что между русскими словами и осями сцены.
*/

import { forwardRef, useImperativeHandle } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TrainerBoard from "./TrainerBoard";

const turns: string[] = [];

jest.mock("@/components/cube/RubiksCube", () => ({
  __esModule: true,
  // Совпадение имён с параметрами настоящего rotateSlice — по контракту ref.
  default: forwardRef(function FakeCube(_props: unknown, ref: unknown) {
    useImperativeHandle(ref, () => ({
      rotateSlice: async (axis: "x" | "y" | "z", index: number, direction: number) => {
        turns.push(`${axis}${index}${direction > 0 ? "+" : "-"}`);
      },
    }));
    return null;
  }),
}));

/*
  Ожидаемые срезы взяты не из bridge.ts, а из согласия моста со сценой,
  закреплённого в bridge.test.ts: грань — это ось и конец, поворот по часовой
  (вид снаружи) — отрицательный координате конца. Например U — верх y (index 1),
  по часовой — direction -1.
*/
const EXPECTED: { name: string; turn: string }[] = [
  { name: "Повернуть верхнюю грань по часовой стрелке (U)", turn: "y1-" },
  { name: "Повернуть верхнюю грань против часовой стрелки (U′)", turn: "y1+" },
  { name: "Повернуть нижнюю грань по часовой стрелке (D)", turn: "y-1+" },
  { name: "Повернуть нижнюю грань против часовой стрелки (D′)", turn: "y-1-" },
  { name: "Повернуть левую грань по часовой стрелке (L)", turn: "x-1+" },
  { name: "Повернуть левую грань против часовой стрелки (L′)", turn: "x-1-" },
  { name: "Повернуть правую грань по часовой стрелке (R)", turn: "x1-" },
  { name: "Повернуть правую грань против часовой стрелки (R′)", turn: "x1+" },
  { name: "Повернуть переднюю грань по часовой стрелке (F)", turn: "z1-" },
  { name: "Повернуть переднюю грань против часовой стрелки (F′)", turn: "z1+" },
  { name: "Повернуть заднюю грань по часовой стрелке (B)", turn: "z-1+" },
  { name: "Повернуть заднюю грань против часовой стрелки (B′)", turn: "z-1-" },
];

beforeEach(() => {
  turns.length = 0;
});

describe("TrainerBoard: повороты граней кнопками", () => {
  it("двенадцать кнопок с русскими подписями", () => {
    render(<TrainerBoard />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(12);
    for (const { name } of EXPECTED) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
  });

  it("каждая кнопка делает четверть оборота своей грани", async () => {
    render(<TrainerBoard />);
    const user = userEvent.setup();

    for (const { name, turn } of EXPECTED) {
      await user.click(screen.getByRole("button", { name }));
      expect(turns.at(-1)).toBe(turn);
    }
    expect(turns).toEqual(EXPECTED.map(({ turn }) => turn));
  });

  it("кнопки лежат в группе с названием — скринридер объявляет их вместе", () => {
    render(<TrainerBoard />);
    expect(screen.getByRole("group", { name: "Повороты граней" })).toBeTruthy();
  });
});
