/**
 * Fase, pausa letiva, prazos das etapas e transições (seções 4.3, 5.1 e 5.2).
 */
import { ETAPAS, FASES, type Ctx, type Data, type Etapa, type EscolaAgg, type Fase, type StatusRenovacao } from "./modelo.js";
import { addD, bizAdd } from "./datas.js";

/** Fase da escola; valor desconhecido ou vazio conta como Implantação. */
export const fase = (e: EscolaAgg): Fase => ((FASES as readonly string[]).includes(e.fase ?? "") ? (e.fase as Fase) : "Implantação");

/** A escola está em pausa quando "hoje" cai entre `de` e `ate` de alguma pausa. */
export const emPausa = (e: EscolaAgg, hoje: Data): boolean =>
  (e.pausas ?? []).some((p) => !!p.de && !!p.ate && hoje >= p.de && hoje <= p.ate);

/** Primeira etapa da Implantação ainda não feita (null se todas foram feitas). */
export const etapaAtual = (e: EscolaAgg) => ETAPAS.find((s) => !e.impl?.[s.k]) ?? null;

/** Escola com renovação "Não renovado". */
export const naoRenovada = (e: EscolaAgg): boolean => e.renovacao?.status === "Não renovado";

/**
 * Prazo de cada etapa da Implantação (seção 4.3). Conta a partir da etapa anterior;
 * se ela não foi feita, a etapa não tem prazo. Sem data de assinatura, nenhum prazo.
 */
export function prazoEtapa(e: EscolaAgg, k: Etapa, ctx: Ctx): Data | null {
  const im = e.impl ?? {};
  const a = e.dataAssinatura;
  const f = ctx.feriados;
  if (!a) return null;
  switch (k) {
    case "passagem":
      return bizAdd(a, 1, f);
    case "ambSol":
      return im.passagem ? bizAdd(im.passagem, 1, f) : null;
    case "ambLib":
      return im.ambSol ? bizAdd(im.ambSol, 3, f) : null;
    case "boasVindas":
      return im.ambLib ? bizAdd(im.ambLib, 1, f) : null;
    case "kickoff":
      return im.boasVindas ? addD(im.boasVindas, 7) : null;
    case "treinamento":
      return im.kickoff ? addD(im.kickoff, 7) : null;
    case "cadastro":
      return addD(a, ctx.config.prazoCadastro);
    case "primeiraAula":
      return e.calendario?.primeiraAulaAgendada ?? null;
  }
}

/** Etapas pendentes com prazo vencido (usado na visão geral para "implantação atrasada"). */
export function etapasAtrasadas(e: EscolaAgg, ctx: Ctx): Etapa[] {
  return ETAPAS.filter((s) => {
    if (e.impl?.[s.k]) return false;
    const p = prazoEtapa(e, s.k, ctx);
    return !!p && p < ctx.hoje;
  }).map((s) => s.k);
}

// ---------------------------------------------------------------- transições (seção 5.1)

/** Alterações a gravar na escola em consequência de uma ação. */
export interface AlteracoesEscola {
  impl?: Partial<Record<Etapa | "kickoffAgendado", Data | null>>;
  fase?: Fase;
  faseDesde?: Data;
  renovacao?: { status: StatusRenovacao };
  saida?: { em: Data };
}

/**
 * Registrar (ou desmarcar, com `data` null) uma etapa. Registrar a primeira aula de uma
 * escola em Implantação a passa para Adoção, com `faseDesde` = dia do registro (`hoje`),
 * e não a data da aula (decisão de 03/12/2026; o front end antigo usava a data da aula).
 */
export function registrarEtapa(e: EscolaAgg, etapa: Etapa | "kickoffAgendado", data: Data | null, hoje: Data): AlteracoesEscola {
  const out: AlteracoesEscola = { impl: { [etapa]: data } };
  if (etapa === "primeiraAula" && data && fase(e) === "Implantação") {
    out.fase = "Adoção";
    out.faseDesde = hoje;
  }
  return out;
}

/** Mudar a fase sempre atualiza `faseDesde`. */
export function mudarFase(e: EscolaAgg, nova: Fase, hoje: Data): AlteracoesEscola {
  return { fase: nova, faseDesde: hoje };
}

/** Status da renovação; "Não renovado" preenche `saida.em` se estiver vazio. */
export function mudarStatusRenovacao(e: EscolaAgg, status: StatusRenovacao, hoje: Data): AlteracoesEscola {
  const out: AlteracoesEscola = { renovacao: { status } };
  if (status === "Não renovado" && !e.saida?.em) out.saida = { em: hoje };
  return out;
}
