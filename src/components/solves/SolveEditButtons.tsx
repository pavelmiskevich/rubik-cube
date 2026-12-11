import Button from "@/components/ui/Button";
import type { SolvePenalty } from "@/lib/penalty";
import type { SolveEdit } from "@/lib/solveEdit";

interface SolveEditButtonsProps {
  penalty: SolvePenalty;
  disabled: boolean;
  onEdit: (edit: SolveEdit) => void;
}

export default function SolveEditButtons({ penalty, disabled, onEdit }: SolveEditButtonsProps) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Действия со сборкой">
      <Button
        type="button"
        variant="secondary"
        aria-pressed={penalty === "plusTwo"}
        disabled={disabled}
        onClick={() => onEdit(penalty === "plusTwo" ? "none" : "plusTwo")}
        className={penalty === "plusTwo" ? "ring-2 ring-accent" : ""}
      >
        +2
      </Button>
      <Button
        type="button"
        variant="secondary"
        aria-pressed={penalty === "dnf"}
        disabled={disabled}
        onClick={() => onEdit(penalty === "dnf" ? "none" : "dnf")}
        className={penalty === "dnf" ? "ring-2 ring-accent" : ""}
      >
        DNF
      </Button>
      <Button type="button" variant="ghost" disabled={disabled} onClick={() => onEdit("delete")}>
        Удалить
      </Button>
    </div>
  );
}
