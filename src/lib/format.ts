import { DNF, TEN_MINUTES_MS } from "./statistics";

/**
 * Speedcubing time formatting: `12.34` under a minute, `1:23.45` above it.
 * Milliseconds are truncated to centiseconds. From ten minutes the fraction
 * disappears: WCA 9f1/9f2 record such results in whole seconds (A7b1).
 */
export function formatSolveTime(ms: number | null): string {
  if (ms === null || Number.isNaN(ms)) return "-";
  if (ms === DNF) return "DNF";

  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);

  if (ms >= TEN_MINUTES_MS) {
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
  }

  const centiseconds = Math.floor((ms % 1000) / 10);
  const fraction = centiseconds.toString().padStart(2, "0");

  if (minutes > 0) {
    return `${minutes}:${seconds.toString().padStart(2, "0")}.${fraction}`;
  }
  return `${seconds}.${fraction}`;
}

/**
 * Сколько сборок не хватает до среднего. Не прочерк: прочерк ничего не
 * объясняет, а человек должен видеть, сколько осталось.
 */
export function averageHint(count: number, needed: number): string | null {
  if (count >= needed) return null;
  return `ещё ${needed - count} до Ao${needed}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Подпись сборки в списках: «сегодня, 04:22», «вчера, 23:10», «20 нояб.,
 * 12:00», а для прошлых лет — ещё и год. Дата, а не порядковый номер: номер
 * считался по месту в выборке из двухсот последних и после двухсотой сборки
 * врал (#123), а номер от общего числа поплыл бы при удалении сборки.
 *
 * `timeZone` не задан — пояс среды, то есть зрителя: поэтому вызывать только
 * в браузере, на сервере пояс чужой. Явный пояс нужен тестам.
 */
export function formatSolveDate(date: Date, now: Date, timeZone?: string): string {
  const dayKey = new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const year = new Intl.DateTimeFormat("ru-RU", { timeZone, year: "numeric" });
  const time = new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);

  const day = dayKey.format(date);
  if (day === dayKey.format(now)) return `сегодня, ${time}`;
  if (day === dayKey.format(new Date(now.getTime() - DAY_MS))) return `вчера, ${time}`;

  const sameYear = year.format(date) === year.format(now);
  const label = new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
  return `${label}, ${time}`;
}
