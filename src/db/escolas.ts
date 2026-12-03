/**
 * Leitura das escolas: monta o documento usado pela API e pelo front end (mesmo formato do
 * banco antigo do painel) e o agregado `EscolaAgg` usado pelas regras de `/domain`.
 */
import type { Ctx, EscolaAgg, Health, InteracaoResumo } from "../domain/index.js";
import { health } from "../domain/index.js";
import type { Db, Tx } from "./client.js";
import type { Prisma } from "./generated/client.js";
import {
  CHAVE_PESSOA,
  FASE,
  MOTIVO_SAIDA,
  ORGANIZACAO,
  PLANTAO,
  PONTO_FOCAL,
  STATUS_RENOVACAO,
  TIPO_INTERACAO,
  dataTexto,
  numero,
} from "./mapeamento.js";

export const INCLUDE_ESCOLA = {
  csResponsavel: { select: { id: true, nome: true } },
  hubspot: true,
  etapas: true,
  pessoas: true,
  calendario: true,
  pausas: { orderBy: { de: "asc" } },
  uso: { orderBy: { semana: "desc" }, take: 1 },
  pesquisas: { orderBy: [{ data: "desc" }, { id: "desc" }] },
  renovacoes: { orderBy: { criadaEm: "desc" }, take: 1 },
  saida: true,
} satisfies Prisma.EscolaInclude;

export type EscolaRow = Prisma.EscolaGetPayload<{ include: typeof INCLUDE_ESCOLA }>;

/** Documento da escola (formato do painel). */
export type EscolaDoc = Omit<EscolaAgg, "interacoes"> & {
  id: string;
  nome: string;
  origem: "hubspot" | "manual" | "planilha";
  motivoManual: string | null;
  cs: string | null;
  csId: string | null;
  vendedor: string | null;
  plano: string | null;
  series: string | null;
  alunosContratados: number | null;
  acv: number | null;
  objetivos: string | null;
  passagemTexto: string | null;
  expansao: string | null;
  pausas: { id: string; de: string | null; ate: string | null; desc: string | null }[];
  hubspot: {
    ids: string[];
    dealId: string | null;
    etapa: string | null;
    nomeNegocio: string | null;
    vendedor: string | null;
    atualizadoNoHubspot: string | null;
    sincronizadoEm: string | null;
  } | null;
  criadaEm: string;
  health?: Health;
};

export function paraDoc(r: EscolaRow): EscolaDoc {
  const impl: Record<string, string | null> = {};
  for (const et of r.etapas) impl[et.etapa] = dataTexto(et.feitaEm);

  const pessoas: Record<string, { nome: string | null; contato: string | null }> = {};
  for (const p of r.pessoas) pessoas[CHAVE_PESSOA[p.papel]] = { nome: p.nome, contato: p.contato };

  const csat = r.pesquisas.find((p) => p.tipo === "CSAT");
  const nps = r.pesquisas.find((p) => p.tipo === "NPS");
  const uso = r.uso[0];
  const ren = r.renovacoes[0];
  const principal = r.hubspot.find((h) => h.ehPrincipal) ?? r.hubspot[0];

  return {
    id: r.id,
    nome: r.nome,
    origem: r.origem,
    motivoManual: r.motivoManual,
    dataAssinatura: dataTexto(r.dataAssinatura),
    cs: r.csResponsavel?.nome ?? null,
    csId: r.csResponsavelId,
    vendedor: r.vendedor,
    acv: numero(r.acv),
    plano: r.plano,
    series: r.series,
    alunosContratados: r.alunosContratados,
    fase: FASE.paraTexto(r.fase),
    faseDesde: dataTexto(r.faseDesde),
    objetivos: r.objetivos,
    passagemTexto: r.passagemTexto,
    expansao: r.expansao,
    pontoFocalStatus: PONTO_FOCAL.paraTexto(r.pontoFocalStatus) as EscolaDoc["pontoFocalStatus"],
    trocaEm: dataTexto(r.trocaEm),
    chamadoRecorrente: r.chamadoRecorrente,
    adocaoOk: r.adocaoOk,
    impl,
    pessoas,
    calendario: r.calendario
      ? {
          inicioAulas: dataTexto(r.calendario.inicioAulas),
          primeiraAulaAgendada: dataTexto(r.calendario.primeiraAulaAgendada),
          decisaoParceiros: dataTexto(r.calendario.decisaoParceiros),
          fimAulas: dataTexto(r.calendario.fimAulas),
          organizacao: ORGANIZACAO.paraTexto(r.calendario.organizacao) as "Bimestral" | "Trimestral" | null,
          plantao: PLANTAO.paraTexto(r.calendario.plantao) as "Bimestral" | "Trimestral" | "Conforme a necessidade" | null,
        }
      : {},
    pausas: r.pausas.map((p) => ({ id: p.id, de: dataTexto(p.de), ate: dataTexto(p.ate), desc: p.descricao })),
    uso: uso
      ? {
          acessoSemanal: numero(uso.acessoSemanal),
          progresso: numero(uso.progresso),
          esperado: numero(uso.esperado),
          aulasAplicadas: uso.aulasAplicadas,
          semanasSemAcesso: uso.semanasSemAcesso,
        }
      : {},
    csat: csat ? { nota: csat.nota, data: dataTexto(csat.data) } : null,
    nps: nps ? { nota: nps.nota, data: dataTexto(nps.data), papel: nps.papelRespondente } : null,
    renovacao: ren
      ? {
          vencimento: dataTexto(ren.vencimento),
          status: STATUS_RENOVACAO.paraTexto(ren.status) as NonNullable<EscolaAgg["renovacao"]>["status"],
          novoAcv: numero(ren.novoAcv),
          acvAdicional: numero(ren.acvAdicional),
        }
      : null,
    saida: r.saida
      ? {
          motivo: MOTIVO_SAIDA.paraTexto(r.saida.motivo) as NonNullable<EscolaAgg["saida"]>["motivo"],
          em: dataTexto(r.saida.em),
          conversaEm: dataTexto(r.saida.conversaEm),
          obs: r.saida.obs,
        }
      : null,
    hubspot: r.hubspot.length
      ? {
          ids: r.hubspot.map((h) => h.dealId),
          dealId: principal?.dealId ?? null,
          etapa: principal?.etapaId ?? null,
          nomeNegocio: principal?.nomeNegocio ?? null,
          vendedor: r.vendedor,
          atualizadoNoHubspot: principal?.atualizadoNoHubspot?.toISOString() ?? null,
          sincronizadoEm: principal?.sincronizadoEm?.toISOString() ?? null,
        }
      : null,
    criadaEm: r.criadaEm.toISOString(),
  };
}

const naoExcluida = { excluidaEm: null } satisfies Prisma.EscolaWhereInput;

/** Interações resumidas por escola (para o relacionamento e as rotinas). */
async function interacoesPorEscola(db: Db | Tx, ids?: string[]): Promise<Map<string, InteracaoResumo[]>> {
  const rows = await db.interacao.findMany({
    where: ids ? { escolaId: { in: ids } } : {},
    select: { escolaId: true, data: true, tipo: true },
  });
  const m = new Map<string, InteracaoResumo[]>();
  for (const i of rows) {
    const l = m.get(i.escolaId) ?? [];
    l.push({ data: dataTexto(i.data)!, tipo: TIPO_INTERACAO.paraTexto(i.tipo) });
    m.set(i.escolaId, l);
  }
  return m;
}

export interface EscolaCarregada {
  doc: EscolaDoc;
  agg: EscolaAgg;
}

/** Carrega escolas não excluídas (todas ou só os ids dados). */
export async function carregarEscolas(db: Db | Tx, ids?: string[]): Promise<EscolaCarregada[]> {
  const rows = await db.escola.findMany({
    where: { ...naoExcluida, ...(ids ? { id: { in: ids } } : {}) },
    include: INCLUDE_ESCOLA,
    orderBy: { nome: "asc" },
  });
  const ints = await interacoesPorEscola(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => {
    const doc = paraDoc(r);
    return { doc, agg: { ...doc, interacoes: ints.get(r.id) ?? [] } };
  });
}

export async function carregarEscola(db: Db | Tx, id: string): Promise<EscolaCarregada | null> {
  return (await carregarEscolas(db, [id]))[0] ?? null;
}

/** Documento com o Health Score calculado. */
export const comHealth = (e: EscolaCarregada, ctx: Ctx): EscolaDoc => ({ ...e.doc, health: health(e.agg, ctx) });
