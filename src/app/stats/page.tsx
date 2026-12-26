import Link from "next/link";
import { auth } from "@/auth";
import { practisedLesson, selectedStatsLesson, statsLessonOptions } from "@/lib/practiceLesson";
import type { Lesson } from "@/content/lessons";
import {
  getSolveLessonSlugsForUser,
  getSolveSummaryForUser,
  getSolvesForUser,
} from "@/lib/solves";
import LessonFilter from "@/components/dashboard/LessonFilter";
import StatisticsDashboard from "@/components/dashboard/StatisticsDashboard";
import Button, { BUTTON_LINK_CLASSES } from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";

export const metadata = {
  title: "Статистика | RubikPlatform",
};

/*
  Ссылка «Повторить загрузку». Обычная <a>, а не Link: повтор должен заново
  спросить сервер, работая и без клиентского JavaScript. Урок берётся из
  параметра адреса, а не из выбранного фильтра: при сбое чтений фильтр пуст,
  и повтор уронил бы в «все сборки» человека, который смотрел урок (#185).
  <a> стилизуется классами кнопки: вложенный <Button> внутрь <a> — битая
  разметка и WCAG 4.1.2 (двойной таб-стоп, непонятная роль скринридеру).
*/
function retryLink(lesson: Lesson | undefined) {
  const href = lesson ? `/stats?lesson=${encodeURIComponent(lesson.slug)}` : "/stats";
  return (
    <a href={href} className={BUTTON_LINK_CLASSES}>
      Повторить загрузку
    </a>
  );
}

/*
  Страница персональная, статически отрисовывать её нечего. Отдельный
  force-dynamic не нужен: auth() читает cookies, а это request-time API —
  сегмент и так рендерится на каждый запрос. По той же причине не нужен и
  connection().
*/
export default async function StatsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    return (
      <EmptyState
        title="Статистика появится после входа"
        description="Сборки сохраняются в аккаунт, поэтому средние считаются только для вошедших."
        action={
          <Link href="/login">
            <Button>Войти</Button>
          </Link>
        }
      />
    );
  }

  // Выбор урока: в нём только уроки, по которым есть сборки. Урок в адресе,
  // которого нет среди них, — «все сборки», а не пустая статистика. Параметр
  // ?lesson= проверяется по курсу независимо от ответа базы: от него строится
  // ссылка повтора, а не от выпавшего выбора (#185).
  const rawLesson = (await searchParams).lesson;
  const requested = practisedLesson(rawLesson);
  const lessonSlugs = await getSolveLessonSlugsForUser(userId);

  // Чтение списка уроков сорвалось там, где адрес просит конкретный урок
  // (#185): молча подменять его общей статистикой нельзя — человек и не
  // заметит, что смотрит не то. Показываем недоступность и храним урок в
  // повторе.
  if (lessonSlugs === null && requested) {
    return (
      <EmptyState
        title="Статистика по уроку временно недоступна"
        description="Не получилось загрузить список уроков с вашими сборками — обычно достаточно перезагрузить страницу."
        action={retryLink(requested)}
      />
    );
  }

  // Чтение уроков сорвалось без запроса ?lesson=: «все сборки» — ровно то,
  // что просили, не хватит только вариантов фильтра.
  const lessons = lessonSlugs === null ? [] : statsLessonOptions(lessonSlugs);
  const selected = selectedStatsLesson(rawLesson, lessons);
  // Средние, спарклайн и список считаются тем же дашбордом, только по
  // отфильтрованным сборкам: правила WCA в statistics.ts не знают об уроках.
  // Сводка — по тому же фильтру, но по всей истории, а не по выборке.
  const filter = selected ? { lessonSlug: selected.slug } : {};
  const [solves, summary] = await Promise.all([
    getSolvesForUser(userId, filter),
    getSolveSummaryForUser(userId, filter),
  ]);

  // null — база не ответила на запрос списка, и это не пустая история (#185):
  // параллельная сводка в это время может назвать положительное число сборок,
  // и «Пока ни одной сборки» противоречило бы ей прямо на экране.
  if (solves === null) {
    return (
      <EmptyState
        title="История временно недоступна"
        description="Не получилось загрузить список сборок — обычно достаточно перезагрузить страницу."
        action={retryLink(requested)}
      />
    );
  }

  if (solves.length === 0) {
    return (
      <EmptyState
        title="Пока ни одной сборки"
        description="Засеките первую сборку на рабочем экране — средние начнут считаться сами."
        action={
          <Link href="/timer">
            <Button>Начать тренировку</Button>
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-bold">Статистика</h1>
      {lessons.length > 0 && <LessonFilter lessons={lessons} selected={selected} />}
      <StatisticsDashboard solves={solves} summary={summary} />
    </div>
  );
}
