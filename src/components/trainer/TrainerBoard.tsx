"use client";

import { useRef } from "react";
import RubiksCube, { type RubiksCubeRef } from "@/components/cube/RubiksCube";
import { sliceTurnsForMove } from "@/lib/cube/bridge";
import type { Face, Move } from "@/lib/cube/moves";
import Button from "@/components/ui/Button";

/*
  Куб на тренажёре вращался только перетаскиванием (#129): человеку без мыши
  — и с клавиатуры, и скринридеру — доставать было нечем. Кнопки ниже закрывают
  это как есть: каждая делает ровно четверть оборота грани, той же дорогой,
  что и жест (мост bridge.ts), а не новой веткой в обработчиках куба.

  На кнопках — буквы нотации: их учат в первом уроке, и кнопка становится
  живым повторением материала. Русская подпись уходит скринридеру.
*/
const FACES: { face: Face; name: string }[] = [
  { face: "U", name: "верхнюю" },
  { face: "D", name: "нижнюю" },
  { face: "L", name: "левую" },
  { face: "R", name: "правую" },
  { face: "F", name: "переднюю" },
  { face: "B", name: "заднюю" },
];

const CONTROLS: { move: Move; label: string; aria: string }[] = FACES.flatMap(
  ({ face, name }) => [
    {
      move: { face, turn: 1 },
      label: face,
      aria: `Повернуть ${name} грань по часовой стрелке (${face})`,
    },
    {
      move: { face, turn: 3 },
      label: `${face}′`,
      aria: `Повернуть ${name} грань против часовой стрелки (${face}′)`,
    },
  ]
);

export default function TrainerBoard() {
  const cubeRef = useRef<RubiksCubeRef>(null);

  const turn = (move: Move) => {
    const [slice] = sliceTurnsForMove(move);
    // Очередь внутри куба раскладывает нажатия по порядку — частые тыкания
    // не гоняют два поворота одновременно.
    void cubeRef.current?.rotateSlice(slice.axis, slice.index, slice.direction);
  };

  return (
    <div className="space-y-4">
      <div className="h-[600px] w-full overflow-hidden rounded-card border bg-surface">
        <RubiksCube ref={cubeRef} />
      </div>
      <div role="group" aria-label="Повороты граней" className="flex flex-wrap gap-2">
        {CONTROLS.map((control) => (
          <Button
            key={control.aria}
            type="button"
            variant="secondary"
            aria-label={control.aria}
            className="min-w-[3.5rem] px-2"
            onClick={() => turn(control.move)}
          >
            {control.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
