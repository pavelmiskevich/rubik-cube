/*
  Ответ фонового потока на запрос скрамбла: чистый обмен проверяется без
  браузера и без настоящего решателя — генератор подменён, важен протокол:
  эхо id, ветки done/failed, живой поток после сбоя.
*/

jest.mock("@/lib/cube/randomStateScrambler", () => ({ generateRandomStateScramble: jest.fn() }));

import { generateRandomStateScramble } from "@/lib/cube/randomStateScrambler";
import { answerScramble } from "./answerScramble";

const generateMock = jest.mocked(generateRandomStateScramble);

beforeEach(() => {
  generateMock.mockReset();
});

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
