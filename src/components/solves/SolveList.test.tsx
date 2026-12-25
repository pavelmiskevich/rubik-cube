/**
 * @jest-environment jsdom
 */

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SolveList from "./SolveList";
import { formatSolveDate } from "@/lib/format";
import type { SolveEntry } from "@/lib/solves";

const MINUTE = 60_000;

/** `count` сборок по минуте друг за другом, последняя — только что. */
function history(count: number): SolveEntry[] {
  const now = Date.now();
  return Array.from({ length: count }, (_, index) => ({
    id: String(index),
    timeMs: 10_000 + index,
    createdAt: new Date(now - (count - 1 - index) * MINUTE),
  }));
}

describe("SolveList", () => {
  it("правит выбранную сборку и снимает повторно выбранный штраф", async () => {
    const user = userEvent.setup();
    const edit = jest.fn().mockResolvedValue({ success: true });
    const [older, newer] = history(2);
    const { rerender } = render(<SolveList solves={[older, newer]} editSolveAction={edit} />);
    const olderRow = () => within(screen.getAllByRole("listitem")[1]);

    await user.click(olderRow().getByRole("button", { name: "+2" }));
    expect(edit).toHaveBeenLastCalledWith(older.id, "plusTwo");

    rerender(<SolveList solves={[{ ...older, isPlusTwo: true }, newer]} editSolveAction={edit} />);
    const plusTwo = olderRow().getByRole("button", { name: "+2", pressed: true });
    await waitFor(() => expect(plusTwo).toHaveProperty("disabled", false));
    await user.click(plusTwo);
    expect(edit).toHaveBeenLastCalledWith(older.id, "none");

    await user.click(olderRow().getByRole("button", { name: "Удалить" }));
    expect(edit).toHaveBeenLastCalledWith(older.id, "delete");
  });

  it("показывает отказ сервера в строке и оставляет сборку в списке", async () => {
    const edit = jest.fn().mockResolvedValue({ success: false, error: "Сборка не найдена" });
    render(<SolveList solves={history(1)} editSolveAction={edit} />);

    await userEvent.click(screen.getByRole("button", { name: "Удалить" }));

    const row = within(screen.getByRole("listitem"));
    expect((await row.findByRole("alert")).textContent).toBe("Сборка не найдена");
    expect(row.getByRole("button", { name: "Удалить" })).toHaveProperty("disabled", false);
  });

  it("свежие сверху, каждая подписана своим моментом", () => {
    const solves = history(3);
    render(<SolveList solves={solves} />);

    const items = within(screen.getByTestId("solve-list")).getAllByRole("listitem");
    expect(items.map((item) => item.querySelector("time")?.dateTime)).toEqual(
      [...solves].reverse().map((solve) => solve.createdAt.toISOString())
    );
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("подпись не зависит от места в выборке, когда сборок больше двухсот", () => {
    // #123: номер считался по месту в выборке и у 205-й сборки застревал на 200.
    const solves = history(205);
    render(<SolveList solves={solves.slice(-200)} />);

    const newest = within(screen.getByTestId("solve-list")).getAllByRole("listitem")[0];
    const at = solves[204].createdAt;
    expect(newest.textContent).toContain(formatSolveDate(at, new Date()));
    expect(newest.textContent).not.toMatch(/№/);
  });

  it("показывает время с учётом штрафа и DNF", () => {
    const [plusTwo, dnf] = history(2);
    render(
      <SolveList
        solves={[
          { ...plusTwo, timeMs: 9000, isPlusTwo: true },
          { ...dnf, isDNF: true },
        ]}
      />
    );

    const [first, second] = within(screen.getByTestId("solve-list")).getAllByRole("listitem");
    expect(first.textContent).toContain("DNF");
    expect(second.textContent).toContain("11.00");
    expect(second.textContent).toContain("+2");
  });

  it("незаписанная сборка помечена, записанная — нет (#207)", () => {
    const [saved, lost] = history(2);
    render(<SolveList solves={[saved, { ...lost, unsaved: true }]} />);

    // Свежие сверху: потерянная — первой строкой и только она помечена.
    const [first, second] = within(screen.getByTestId("solve-list")).getAllByRole("listitem");
    expect(first.textContent).toContain("не записана");
    expect(second.textContent).not.toContain("не записана");
  });
});
