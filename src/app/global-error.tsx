"use client";

import { useEffect } from "react";

/*
  Issue #128: последний рубеж — отказывает сам корневой layout. Здесь Next
  отдаёт разметку целиком нам, поэтому приходится рисовать <html> и <body>
  самим. Следствия: globals.css до этого экрана не доходит (цвета зашиты
  inline в тёмной теме), а metadata не работает — заголовок страницы обычным
  React-<title>.
*/
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  // Серверного лога у этого экрана может и не быть — пишем в консоль браузера.
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="ru">
      <head>
        <title>Сайт временно не работает</title>
      </head>
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0B0D10",
          color: "#E8EAED",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <main style={{ maxWidth: "28rem", padding: "2rem 1.5rem", textAlign: "center" }}>
          <h1 style={{ fontSize: "1.5rem", fontWeight: 700, margin: 0 }}>
            Сайт временно не работает
          </h1>
          <p style={{ color: "#A3A3A3", lineHeight: 1.6 }}>
            Ошибка оказалась выше, чем страница умеет чинить. Попробуйте
            обновить — чаще всего этого достаточно.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              marginTop: "1.25rem",
              border: "none",
              borderRadius: "0.625rem",
              background: "#6B4AF0",
              color: "#FFFFFF",
              padding: "0.625rem 1.5rem",
              fontSize: "1rem",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Обновить страницу
          </button>
        </main>
      </body>
    </html>
  );
}
