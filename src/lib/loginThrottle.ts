import { failureCount, recordFailure, resetLimit } from "@/lib/rate-limit";

/*
  Ограничение входа по паролю (#101). Считаются только неудачи — верный
  пароль лимит не расходует, — и по двум ключам сразу:

  - пара «адрес + email»: подбор пароля к одному аккаунту. Соседи за общим
    адресом (офис, мобильный оператор) входят каждый в свой аккаунт и друг
    друга не блокируют. Успешный вход этот счётчик сбрасывает;
  - адрес целиком: перебор многих аккаунтов с одного адреса. Успешный вход его
    не сбрасывает — иначе перебор разбавлялся бы входами в собственный аккаунт.

  Проверка стоит в authorize, а не в форме: адрес входа библиотеки принимает
  запросы и напрямую.
*/

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_FAILURES_PER_ACCOUNT = 5;
export const LOGIN_FAILURES_PER_IP = 50;

/** Код отказа по лимиту — его видит форма и адрес перенаправления библиотеки. */
export const LOGIN_RATE_LIMITED = "rate_limited";

const accountKey = (ip: string, email: string) => `login:${ip}:${email}`;
const ipKey = (ip: string) => `login:${ip}`;

/*
  Проверка без резерва не защищала от параллельной волны (#214): лимит
  смотрел только на записанные неудачи, а неудачу авторизация записывает лишь
  после базы и bcrypt — за это время десятки запросов одной волны проходили
  проверку все разом. Поэтому попытка резервируется синхронно, до первого
  await, и слот держится до её завершения.

  Как и счётчики в rate-limit, карта живёт на globalThis: сборки серверных
  действий и роут-хендлеров имеют каждая свою копию модуля.
*/
const globalForLoginInFlight = globalThis as unknown as {
  loginInFlight?: Map<string, number>;
};
const inFlight = (globalForLoginInFlight.loginInFlight ??= new Map<string, number>());

/** Занять слот попытки под общим лимитом «неудачи + в полёте». Удалось — true. */
function tryReserve(key: string, limit: number): boolean {
  const active = inFlight.get(key) ?? 0;
  if (failureCount(key) + active >= limit) return false;
  inFlight.set(key, active + 1);
  return true;
}

/** Освободить слот; повторный вызов безвреден — чужой слот не отнимется. */
function release(key: string): void {
  const active = (inFlight.get(key) ?? 0) - 1;
  if (active <= 0) inFlight.delete(key);
  else inFlight.set(key, active);
}

/**
 * Проверить лимит и синхронно зарезервировать попытку по обоим ключам.
 * `null` — лимит исчерпан неудачами и попытками в полёте, запрос отклоняется
 * до базы и bcrypt. Иначе возвращает освобождение — его обязано вызвать
 * `finally` авторизации; резерв переживает только саму проверку.
 */
export function loginStart(ip: string, email: string): (() => void) | null {
  const account = accountKey(ip, email);
  const address = ipKey(ip);
  if (!tryReserve(account, LOGIN_FAILURES_PER_ACCOUNT)) return null;
  if (!tryReserve(address, LOGIN_FAILURES_PER_IP)) {
    release(account);
    return null;
  }
  let freed = false;
  return () => {
    if (freed) return;
    freed = true;
    release(account);
    release(address);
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
