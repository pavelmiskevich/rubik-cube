/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      /*
        Аватары Google (issue #220). Прежний шаблон lh3 + "/a/**" не пропускал
        распространённые ссылки вида /a-/... и поддомены lh4–lh6, а также
        региональные lh7(-us/-eu/-asia): профиль падал с «Invalid src prop».
        googleusercontent.com — принадлежит Google, поэтому один шаблон на
        поддомены и любые пути безопасен; чужие домены и http матчер по-прежнему
        отклоняет (проверено тестом src/lib/googleAvatarImages.test.ts).
      */
      {
        protocol: "https",
        hostname: "*.googleusercontent.com",
        pathname: "/**",
      }
    ]
  },
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        /*
          Камера разрешена своему сайту и только ему: ею снимают кубик на
          /solve. Разрешение — на весь сайт, а не на один маршрут: политика
          действует на документ, и человек, пришедший на /solve по ссылке из
          меню, остаётся в документе той страницы, с которой пришёл. Чужим
          встроенным фреймам камера по-прежнему закрыта, а спросить человека
          браузер всё равно спросит.
        */
        { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
        /*
          Только HTTPS на год. Без includeSubDomains и preload: домен общий с
          соседними проектами, и заголовок не должен обязывать их к HTTPS.
          По HTTP браузер заголовок не принимает, так что localhost он не
          задевает.
        */
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
      ],
    }];
  },
};

export default nextConfig;
