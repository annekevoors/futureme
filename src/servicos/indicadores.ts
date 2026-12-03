/**
 * Indicadores da Visão geral (mesmas regras de `function vVisao` do front end antigo).
 */
import { days, emPausa, etapaAtual, etapasAtrasadas, fase, FASES, health, prazoEtapa } from "../domain/index.js";
import { carregarEscolas } from "../db/escolas.js";
import { dataBanco } from "../db/mapeamento.js";
import { ctxAtual, type Deps } from "./base.js";

export async function indicadores(d: Deps) {
  const ctx = await ctxAtual(d);
  const T = ctx.hoje;
  const es = (await carregarEscolas(d.db)).filter((e) => e.doc.renovacao?.status !== "Não renovado");

  const dist = { "Saudável": 0, "Atenção": 0, "Em risco": 0, sem: 0 };
  for (const e of es) dist[health(e.agg, ctx).status ?? "sem"]++;

  const impl = es.filter((e) => fase(e.agg) === "Implantação");
  const atrasadas = impl.filter((e) => etapasAtrasadas(e.agg, ctx).length && !emPausa(e.agg, T));

  const cadastradas = es.filter((e) => e.agg.impl?.cadastro && e.agg.dataAssinatura);
  const noPrazo = cadastradas.filter((e) => (days(e.agg.dataAssinatura, e.agg.impl!.cadastro) ?? Infinity) <= ctx.config.prazoCadastro);

  const ids = es.map((e) => e.doc.id);
  const abertas = await d.db.tarefa.findMany({ where: { status: "aberta", escolaId: { in: ids } }, select: { prazo: true } });
  const hoje = dataBanco(T)!.getTime();
  const vencidas = abertas.filter((t) => t.prazo.getTime() < hoje).length;
  const paraHoje = abertas.filter((t) => t.prazo.getTime() === hoje).length;

  const renovacoes = es
    .filter((e) => {
      const r = e.doc.renovacao;
      return r?.vencimento && r.status !== "Renovado" && r.status !== "Não renovado" && (days(T, r.vencimento) ?? 999) <= 90;
    })
    .sort((a, b) => a.doc.renovacao!.vencimento!.localeCompare(b.doc.renovacao!.vencimento!))
    .map((e) => ({ id: e.doc.id, nome: e.doc.nome, vencimento: e.doc.renovacao!.vencimento, status: e.doc.renovacao!.status ?? "Em aberto", acv: e.doc.acv }));

  return {
    hoje: T,
    escolas: es.length,
    porFase: Object.fromEntries(FASES.map((f) => [f, es.filter((e) => fase(e.agg) === f).length])),
    implantacao: {
      total: impl.length,
      atrasadas: atrasadas.map((e) => {
        const s = etapaAtual(e.agg);
        return { id: e.doc.id, nome: e.doc.nome, etapa: s?.n ?? null, prazo: s ? prazoEtapa(e.agg, s.k, ctx) : null, dias: days(e.agg.dataAssinatura, T) };
      }),
    },
    cadastroNoPrazo: {
      percentual: cadastradas.length ? Math.round((noPrazo.length / cadastradas.length) * 100) : null,
      noPrazo: noPrazo.length,
      cadastradas: cadastradas.length,
    },
    health: dist,
    tarefas: { abertas: abertas.length, vencidas, hoje: paraHoje },
    renovacoes90: renovacoes,
  };
}
