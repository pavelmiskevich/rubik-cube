import { generateRandomStateScramble } from "@/lib/cube/randomStateScrambler";
import { tablesReady } from "@/lib/cube/shortSolverTables";
import { ScrambleRequest, ScrambleResponse } from "./scramble";

/*
  Ответ фонового потока на запрос экрана. Отдельно от `scramble.ts`, чтобы
  код поиска попадал только в бандл потока, а не в бандл страницы.
*/

export function answerScramble(
  request: ScrambleRequest,
  now: () => number = () => performance.now()
): ScrambleResponse {
  const builtTables = !tablesReady();
  const start = now();
  try {
    return {
      id: request.id,
      kind: "done",
      notation: generateRandomStateScramble(),
      ms: now() - start,
      builtTables,
    };
  } catch {
    return { id: request.id, kind: "failed" };
  }
}
