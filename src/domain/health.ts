/**
 * Eventos críticos e Health Score (seções 5.3 e 5.4).
 */
import type { Ctx, EscolaAgg, InteracaoResumo, StatusHealth } from "./modelo.js";
import { days } from "./datas.js";
import { emPausa, fase } from "./escola.js";

const num = (v: unknown): number | null => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const pct = (v: unknown) => (num(v) == null ? "—" : `${Math.round(Number(v))}%`);

/** Data da interação mais recente (opcionalmente filtrada), ou null. */
export function ultimaInteracao(e: EscolaAgg, filtro?: (i: InteracaoResumo) => boolean): string | null {
  let ult: string | null = null;
  for (const i of e.interacoes ?? []) {
    if (!i.data || (filtro && !filtro(i))) continue;
    if (!ult || i.data > ult) ult = i.data;
  }
  return ult;
}

/** Cada evento crítico, sozinho, coloca a escola Em risco. */
export function criticos(e: EscolaAgg, ctx: Ctx): string[] {
  const u = e.uso ?? {};
  const out: string[] = [];
  const c = ctx.config;
  if (e.pontoFocalStatus === "Saiu, sem substituto") out.push("Ponto focal saiu sem substituto definido");
  const ssa = num(u.semanasSemAcesso);
  if (!emPausa(e, ctx.hoje) && ssa != null && ssa >= 3) out.push(`${ssa} semanas letivas seguidas sem acessos`);
  const nps = num(e.nps?.nota);
  if (nps != null && nps <= 6 && e.nps?.papel === "Decisor") out.push("NPS detrator dado pelo decisor");
  if (e.chamadoRecorrente) out.push("Chamados recorrentes sobre o mesmo problema sem solução");
  if (fase(e) === "Adoção" && e.faseDesde && (days(e.faseDesde, ctx.hoje) ?? 0) > 7 * c.adocaoSemanas && !e.adocaoOk)
    out.push(`Adoção passou de ${c.adocaoSemanas} semanas sem a escola ficar Saudável`);
  return out;
}

export type ChaveComponente = "uso" | "progresso" | "relac" | "nps" | "csat";

export interface Componente {
  k: ChaveComponente;
  nome: string;
  peso: number;
  /** Valor normalizado de 0 a 1; null quando não há dado. */
  valor: number | null;
  resumo: string;
}

export interface Health {
  score: number | null;
  componentes: Componente[];
  /** Σ(peso dos que têm dado) / Σ(todos os pesos). */
  cobertura: number;
  status: StatusHealth | null;
  criticos: string[];
}

export function health(e: EscolaAgg, ctx: Ctx): Health {
  const c = ctx.config;
  const w = c.pesos;
  const u = e.uso ?? {};
  const pf = e.pessoas?.pontoFocal ?? {};
  const lc = ultimaInteracao(e);
  const dc = lc ? days(lc, ctx.hoje) : null;

  const acesso = num(u.acessoSemanal);
  const prog = num(u.progresso);
  const esp = num(u.esperado);
  const npsN = num(e.nps?.nota);
  const csatN = num(e.csat?.nota);

  const a = pf.nome && e.pontoFocalStatus !== "Saiu, sem substituto" ? 1 : 0;
  const b = dc == null ? 0 : dc <= 30 ? 1 : dc <= 60 ? 0.5 : 0;
  // Sem ponto focal registrado e sem nenhuma interação, o relacionamento fica "sem dado"
  // (decisão de 03/12/2026; a seção 5.4 dizia que ele nunca ficava sem dado).
  const relacSemDado = !pf.nome && dc == null;

  const componentes: Componente[] = [
    {
      k: "uso",
      nome: "Uso",
      peso: +w.uso,
      valor: acesso == null ? null : Math.min(1, acesso / 100),
      resumo: acesso == null ? "sem dado" : `${pct(acesso)} acessaram na semana`,
    },
    {
      k: "progresso",
      nome: "Progresso",
      peso: +w.progresso,
      valor: prog == null || !esp ? null : Math.min(1, prog / esp),
      resumo: prog == null ? "sem dado" : `${pct(prog)} de ${pct(esp)} esperado`,
    },
    {
      k: "relac",
      nome: "Relacionamento",
      peso: +w.relac,
      valor: relacSemDado ? null : (a + b) / 2,
      resumo: relacSemDado ? "sem dado" : `${pf.nome ? "ponto focal registrado" : "sem ponto focal"} · ${dc == null ? "sem contato" : `último contato há ${dc} dias`}`,
    },
    {
      k: "nps",
      nome: "NPS",
      peso: +w.nps,
      valor: npsN == null ? null : npsN / 10,
      resumo: npsN == null ? "ainda sem NPS" : `${npsN} de 10`,
    },
    {
      k: "csat",
      nome: "CSAT",
      peso: +w.csat,
      valor: csatN == null ? null : (csatN - 1) / 4,
      resumo: csatN == null ? "ainda sem CSAT" : `${csatN} de 5`,
    },
  ];

  const comDado = componentes.filter((x) => x.valor != null);
  const pesoComDado = comDado.reduce((s, x) => s + x.peso, 0);
  const pesoTotal = componentes.reduce((s, x) => s + x.peso, 0);
  const score = pesoComDado ? Math.round((comDado.reduce((s, x) => s + x.valor! * x.peso, 0) / pesoComDado) * 100) : null;
  const cr = criticos(e, ctx);
  const status: StatusHealth | null = cr.length
    ? "Em risco"
    : score == null
      ? null
      : score >= c.faixas.saudavel
        ? "Saudável"
        : score >= c.faixas.atencao
          ? "Atenção"
          : "Em risco";

  return { score, componentes, cobertura: pesoTotal ? pesoComDado / pesoTotal : 0, status, criticos: cr };
}
