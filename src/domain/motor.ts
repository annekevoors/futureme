/**
 * Algoritmo do motor (seção 6.1), dividido em duas funções puras:
 * - `avaliar`: o que as rotinas querem ver aberto agora;
 * - `reconciliar`: o que criar, reabrir e resolver, comparando com as tarefas existentes.
 * A camada de jobs grava o resultado no banco.
 */
import type { Ctx, Data, EscolaAgg, Responsavel } from "./modelo.js";
import { emPausa, fase, naoRenovada } from "./escola.js";
import { ROTINAS, rotinaAtiva, type Rotina, type TarefaRotina } from "./rotinas.js";

/** `"a_" + rotina + "_" + escola + "_" + c`, trocando o que está fora de [A-Za-z0-9_-] por "-". */
export const chaveTarefa = (rotina: string, escolaId: string, c: string): string =>
  `a_${rotina}_${escolaId}_${c}`.replace(/[^A-Za-z0-9_-]/g, "-");

export interface TarefaDesejada extends TarefaRotina {
  chave: string;
  regra: string;
  escolaId: string;
}

/** Rotinas que avaliam escolas "Não renovado" (correção do bug da seção 6.1). */
const ROTINAS_NAO_RENOVADO = new Set(["saida"]);

export interface ErroRotina {
  regra: string;
  escolaId: string;
  mensagem: string;
}

/** Diz se a rotina se aplica à escola agora (ativa, pausa, filtros de fase e "Não renovado"). */
export function rotinaSeAplica(r: Rotina, e: EscolaAgg, ctx: Ctx): boolean {
  if (!rotinaAtiva(r.id, ctx)) return false;
  if (naoRenovada(e) && !ROTINAS_NAO_RENOVADO.has(r.id)) return false;
  if (r.pausa && emPausa(e, ctx.hoje)) return false;
  const f = fase(e);
  if (r.impl && f !== "Implantação") return false;
  if (r.semImpl && f === "Implantação") return false;
  return true;
}

/**
 * Avalia as escolas e devolve as tarefas desejadas por chave.
 * As escolas "Não renovado" são avaliadas só pela rotina `saida`; as demais, por todas.
 */
export function avaliar(
  escolas: EscolaAgg[],
  ctx: Ctx,
  rotinas: Rotina[] = ROTINAS,
): { quero: Map<string, TarefaDesejada>; erros: ErroRotina[] } {
  const quero = new Map<string, TarefaDesejada>();
  const erros: ErroRotina[] = [];
  for (const e of escolas) {
    for (const r of rotinas) {
      if (!rotinaSeAplica(r, e, ctx)) continue;
      let lista: TarefaRotina[] = [];
      try {
        lista = r.run(e, ctx) ?? [];
      } catch (x) {
        erros.push({ regra: r.id, escolaId: e.id, mensagem: x instanceof Error ? x.message : String(x) });
        continue;
      }
      for (const t of lista) {
        const chave = chaveTarefa(r.id, e.id, t.c);
        quero.set(chave, { ...t, chave, regra: r.id, escolaId: e.id });
      }
    }
  }
  return { quero, erros };
}

export type StatusTarefa = "aberta" | "feita" | "dispensada" | "resolvida";

/** O mínimo que o motor precisa saber de uma tarefa já gravada. */
export interface TarefaExistente {
  chave: string | null;
  origem: "auto" | "manual";
  status: StatusTarefa;
  prazo: Data;
  escolaId: string | null;
}

export interface NovaTarefa {
  chave: string;
  origem: "auto";
  regra: string;
  escolaId: string;
  titulo: string;
  porque: string;
  responsavel: Responsavel;
  prazo: Data;
  status: "aberta";
  criadaEm: Data;
}

export interface Reconciliacao {
  criar: NovaTarefa[];
  reabrir: { chave: string; porque: string; prazo: Data }[];
  resolver: { chave: string; resolvidaEm: Data }[];
}

export interface OpcoesReconciliar {
  /** Ids das escolas que existem (não excluídas). */
  escolasExistentes: ReadonlySet<string>;
  /**
   * Ids das escolas avaliadas nesta execução. Quando o motor roda só para uma escola
   * (gatilho por escrita), só as tarefas dessas escolas podem ser resolvidas.
   * Omitido = todas as escolas foram avaliadas.
   */
  escopo?: ReadonlySet<string>;
}

export function reconciliar(
  quero: ReadonlyMap<string, TarefaDesejada>,
  existentes: Iterable<TarefaExistente>,
  hoje: Data,
  op: OpcoesReconciliar,
): Reconciliacao {
  const porChave = new Map<string, TarefaExistente>();
  const lista = [...existentes];
  for (const t of lista) if (t.chave) porChave.set(t.chave, t);

  const out: Reconciliacao = { criar: [], reabrir: [], resolver: [] };

  for (const [chave, t] of quero) {
    const cur = porChave.get(chave);
    if (!cur) {
      out.criar.push({
        chave,
        origem: "auto",
        regra: t.regra,
        escolaId: t.escolaId,
        titulo: t.t,
        porque: t.w,
        responsavel: t.r,
        prazo: t.p || hoje,
        status: "aberta",
        criadaEm: hoje,
      });
    } else if (cur.status === "resolvida") {
      out.reabrir.push({ chave, porque: t.w, prazo: t.fixo ? cur.prazo : t.p || cur.prazo });
    }
    // aberta, feita ou dispensada: não mexer
  }

  for (const t of lista) {
    if (t.origem !== "auto" || t.status !== "aberta" || !t.chave || quero.has(t.chave)) continue;
    if (!t.escolaId || !op.escolasExistentes.has(t.escolaId)) continue;
    if (op.escopo && !op.escopo.has(t.escolaId)) continue;
    out.resolver.push({ chave: t.chave, resolvidaEm: hoje });
  }

  return out;
}

/** Quantas execuções do motor manter no histórico. */
export const EXECUCOES_MANTIDAS = 90;
