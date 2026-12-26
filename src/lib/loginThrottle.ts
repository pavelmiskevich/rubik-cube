import { checkLimit, recordFailure, resetLimit } from "@/lib/rate-limit";
import { LOGIN_RATE_LIMITED } from "@/lib/credentialLimits";

/*
  Ограничение входа по паролю (#101). Считаются только неудачи — верный
  пароль лимит не расходует, — и по двум ключам сразу:

  - пара «адрес + email»: подбор пароля к одному аккаунту. Соседи за общим
    адресом (офис, мобильный оператор) входят каждый в свой аккаунт и друг
    друга не блокируют. Успешный вход этот счётчик сбрасывает;
  - адрес целиком: перебор многих аккаунтов с одного адреса. Успешный вход его
    не сбрасывает — иначе перебор разбавлялся бы входами в собственный аккаунт.

  Проверка стоит в authorize, а не в форме: адрес входа библиотеки принимает
  запросы и напрямую, мимо формы.

  Проверка неудач ничего не расходует, поэтому волна параллельных запросов
  проходила лимит целиком, пока первая не получала ответа от базы и bcrypt
  (#214): попытки в полёте занимают тот же бюджет через резерв —
  loginTryReserve.
*/

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_FAILURES_PER_ACCOUNT = 5;
export const LOGIN_FAILURES_PER_IP = 50;

/**
 * Код отказа по лимиту — его видит форма и адрес перенаправления библиотеки.
 * Сама константа с #213 переехала в клиент-безопасный credentialLimits: её
 * читает и форма входа; реэкспорт сохраняет прежние импорты.
 */
export { LOGIN_RATE_LIMITED };

const accountKey = (ip: string, email: string) => `login:${ip}:${email}`;
const ipKey = (ip: string) => `login:${ip}`;

/*
  Попытки в полёте — по тем же ключам, что и неудачи. На globalThis по той же
  причине, что и счётчики лимита: Next собирает обработчики маршрутов и
  серверные действия в слои с отдельной копией модуля (#101). Записи живут
  только время проверки пароля и снимаются в finally, чистить их не от чего.
*/
const globalForInFlight = globalThis as unknown as { loginInFlight?: Map<string, number> };
const inFlight = (globalForInFlight.loginInFlight ??= new Map<string, number>());

const reservedBy = (key: string) => inFlight.get(key) ?? 0;

/** Исчерпан ли лимит неудач для пары или для адреса. Попытку не расходует. */
export function loginBlocked(ip: string, email: string): boolean {
  const account = accountKey(ip, email);
  const ipOnly = ipKey(ip);
  return (
    !checkLimit(account, {
      limit: LOGIN_FAILURES_PER_ACCOUNT,
      reserved: reservedBy(account),
    }).allowed ||
    !checkLimit(ipOnly, { limit: LOGIN_FAILURES_PER_IP, reserved: reservedBy(ipOnly) }).allowed
  );
}

/**
 * Проверить лимит и занять в нём место под попытку — всё синхронно, чтобы
 * между проверкой и резервом не встал другой запрос. Возвращает снятие резерва
 * (идемпотентное) или null, если лимит исчерпан. Снимать в finally: незанятые
 * обратно попытки копились бы как ложные неудачи.
 */
export function loginTryReserve(ip: string, email: string): (() => void) | null {
  if (loginBlocked(ip, email)) return null;

  const keys = [accountKey(ip, email), ipKey(ip)];
  for (const key of keys) inFlight.set(key, reservedBy(key) + 1);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const key of keys) {
      const left = reservedBy(key) - 1;
      if (left > 0) inFlight.set(key, left);
      else inFlight.delete(key);
    }
  };
}

/** Неудача: неверный пароль или неизвестный адрес — считаются одинаково. */
export function loginFailed(ip: string, email: string): void {
  recordFailure(accountKey(ip, email), { windowMs: LOGIN_WINDOW_MS });
  recordFailure(ipKey(ip), { windowMs: LOGIN_WINDOW_MS });
}

/** Успех сбрасывает счётчик пары, но не адреса. */
export function loginSucceeded(ip: string, email: string): void {
  resetLimit(accountKey(ip, email));
}
