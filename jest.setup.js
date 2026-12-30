/*
  jsdom не приносит TextEncoder/TextDecoder, а формы читают клиент-безопасный
  credentialLimits, где он создаётся при загрузке модуля (#213). В node-окружении
  они есть — подстановка безвредна.
*/
/* eslint-disable-next-line @typescript-eslint/no-require-imports -- jest грузит setup-файлы как CommonJS без трансляции */
const { TextEncoder, TextDecoder } = require("node:util");

Object.assign(globalThis, { TextEncoder, TextDecoder });
