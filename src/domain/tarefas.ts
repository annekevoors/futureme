/**
 * Ações sobre tarefas (PATCH /api/tarefas/:id, seção 8).
 */
import type { Ctx, Data } from "./modelo.js";
import { bizAdd, maxData } from "./datas.js";
import type { StatusTarefa } from "./motor.js";

export type AcaoTarefa = "feita" | "dispensar" | "adiar" | "reabrir";

export interface TarefaAtual {
  status: StatusTarefa;
  prazo: Data;
  adiada: number;
}

export interface AlteracoesTarefa {
  status?: StatusTarefa;
  prazo?: Data;
  adiada?: number;
  feitaEm?: Data | null;
  feitaPor?: string | null;
  resolvidaEm?: Data | null;
}

export function aplicarAcao(t: TarefaAtual, acao: AcaoTarefa, ctx: Ctx, usuario: string): AlteracoesTarefa {
  switch (acao) {
    case "feita":
      return { status: "feita", feitaEm: ctx.hoje, feitaPor: usuario };
    case "dispensar":
      return { status: "dispensada", feitaEm: ctx.hoje, feitaPor: usuario };
    case "adiar":
      // +2 dias úteis a partir do maior entre o prazo e hoje
      return { prazo: bizAdd(maxData(t.prazo, ctx.hoje), 2, ctx.feriados), adiada: (t.adiada || 0) + 1 };
    case "reabrir":
      return { status: "aberta", feitaEm: null, feitaPor: null, resolvidaEm: null };
  }
}
