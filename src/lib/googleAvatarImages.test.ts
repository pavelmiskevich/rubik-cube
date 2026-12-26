/*
  Аватары Google и images.remotePatterns (#220). Проверка идёт собственным
  матчером next — тем же, по которому /_next/image и SSR-валидация сверяют
  URL в рантайме. next.config.mjs читается как файл: тест обязан держать
  настоящий конфиг, а не копию шаблонов, иначе проверка разошлась бы с тем,
  что видит сервер.
*/

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { matchRemotePattern } from "next/dist/shared/lib/match-remote-pattern";
import type { RemotePattern } from "next/dist/shared/lib/image-config";

const config = new Function(
  readFileSync(join(__dirname, "..", "..", "next.config.mjs"), "utf8").replace(
    "export default nextConfig",
    "return nextConfig"
  )
)() as { images: { remotePatterns: RemotePattern[] } };

const allows = (href: string) =>
  config.images.remotePatterns.some((pattern) =>
    matchRemotePattern(pattern, new URL(href))
  );

describe("next.config: аватары Google в remotePatterns (#220)", () => {
  it.each([
    "https://lh3.googleusercontent.com/a-/ALV-UjV6fTg-demo",
    "https://lh4.googleusercontent.com/a/ACg8ocK-demo",
    "https://lh5.googleusercontent.com/a/default-user=s96-c",
    "https://lh6.googleusercontent.com/a-/AAuE7m-demo",
    "https://lh7-us.googleusercontent.com/a-/regional-demo",
    "https://lh3.googleusercontent.com/photo.jpg",
  ])("проходит валидацию: %s", (href) => {
    expect(allows(href)).toBe(true);
  });

  it("чужие домены и http по-прежнему запрещены", () => {
    expect(allows("https://evil.example.com/a/x")).toBe(false);
    expect(allows("https://googleusercontent.com.evil.example/a/x")).toBe(false);
    expect(allows("http://lh3.googleusercontent.com/a/x")).toBe(false);
  });
});
