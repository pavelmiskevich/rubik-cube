import { ScrambleRequest, ScrambleResponse } from "./scramble";
import { answerScramble } from "./answerScramble";

/*
  Фоновый поток скрамблера. Живёт, пока открыт экран `/timer`, и держит таблицы
  поиска: их строит первый запрос, остальные берут готовые. Вся логика —
  в `answerScramble.ts`, здесь только почтальон.
*/

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ScrambleRequest>) => void) | null;
  postMessage(message: ScrambleResponse): void;
};

scope.onmessage = (event) => {
  scope.postMessage(answerScramble(event.data));
};
