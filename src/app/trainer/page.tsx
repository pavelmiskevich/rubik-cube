import TrainerBoard from "@/components/trainer/TrainerBoard";

export const metadata = {
  title: "3D-тренажёр | RubikPlatform",
};

export default function TrainerPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-bold">3D-тренажёр</h1>
      <TrainerBoard />
      <p className="text-muted">
        Вращайте слои мышью или свайпом по граням куба. Драг вне куба вращает
        камеру. Кнопки под кубиком поворачивают грань с клавиатуры.
      </p>
    </div>
  );
}
