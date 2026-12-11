"use server";

import { refresh } from "next/cache";
import { deleteSolve, setSolvePenalty, type SolveEditResult } from "./timer";
import type { SolveEdit } from "@/lib/solveEdit";

export async function editStatsSolve(id: string, edit: SolveEdit): Promise<SolveEditResult> {
  const result = await (edit === "delete" ? deleteSolve(id) : setSolvePenalty(id, edit));
  if (result.success) refresh();
  return result;
}
