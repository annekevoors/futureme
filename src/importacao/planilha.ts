/**
 * Leitura da planilha "Controle - CS Pedagógico" e conversão para o modelo do painel.
 * Usado por `scripts/importar-planilha.ts`. Só lê e transforma: quem grava é o script.
 *
 * Mapeamento (decidido na importação de 03/12/2026):
 * - escolas: a união das abas, casando os nomes escritos de jeitos diferentes; as linhas
 *   "Diagnóstico EM" são um produto da mesma escola e não viram escola separada;
 * - ACV, séries e expansão: aba "ACV - Potencial";
 * - plano, fase, situação da renovação, vencimento e anotações do CS: aba "CS EStratégico"
 *   (o vencimento cai para a aba de ACV quando falta);
 * - uso da plataforma: vira `progresso`, com `esperado` = uso ideal do plano (aba Config);
 * - NPS: o "Primeiro NPS" (o de 3 meses);
 * - etapas da Implantação: aba Onboarding, só para escolas em "Fase 1 - Onboarding".
 */
import type ExcelJS from "exceljs";
import type { Data, Etapa, Fase, StatusRenovacao } from "../domain/index.js";

type Valor = string | number | boolean | Date | null;

/** Valor de uma célula, já com o resultado das fórmulas e sem erros (#REF!, #N/A…). */
export function valor(c: ExcelJS.CellValue | undefined): Valor {
  if (c == null) return null;
  if (c instanceof Date) return c;
  if (typeof c === "object") {
    if ("error" in c) return null;
    if ("result" in c) return valor(c.result as ExcelJS.CellValue);
    if ("richText" in c) return c.richText.map((t) => t.text).join("");
    if ("text" in c) return String(c.text);
    return null;
  }
  if (typeof c === "string") {
    const t = c.trim();
    return t === "" || /^#(REF|N\/A|ERROR|VALUE|DIV\/0|NAME)/i.test(t) ? null : t;
  }
  return c;
}

export const texto = (v: Valor): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim() || null;

export function numero(v: Valor): number | null {
  if (v == null || v instanceof Date || typeof v === "boolean") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = v.replace("%", "").trim();
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return s && Number.isFinite(n) ? n : null;
}

/** Data `AAAA-MM-DD` de uma célula de data ou de um texto dd/mm/aaaa. Textos como "setembro" ou "23 - Out" dão null. */
export function data(v: Valor): Data | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = texto(v);
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const [d, mes, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(a, mes - 1, d));
  if (dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

const sim = (v: Valor) => /^sim$/i.test(texto(v) ?? "");

/** Grafias da mesma escola em abas diferentes. */
const APELIDOS: Record<string, string> = {
  dominos: "dominus",
  esmeralda: "esmeraldas",
};

/** Chave para casar os nomes: sem acento, sem "Colégio", sem pontuação, em minúsculas. */
export function chaveEscola(nome: string): string {
  const k = nome
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\binst\./g, "instituto ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\bcolegio\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return APELIDOS[k] ?? k;
}

/** Nomes como a escola deve aparecer no painel, quando as abas divergem ou estão em caixa alta. */
const NOME_PREFERIDO: Record<string, string> = {
  dominus: "Colégio Dominus",
  esmeraldas: "Colégio Esmeraldas",
  medici: "Colégio Médici",
  "premium santa clara": "Colégio Premium Santa Clara",
  "centro educacional gomes pereira": "Centro Educacional Gomes Pereira",
  "sociedade educacional renato cozzolino": "Sociedade Educacional Renato Cozzolino",
  "instituto monsenhor hipolito": "Instituto Monsenhor Hipólito",
  "maple bear": "Maple Bear",
  compa: "COMPA",
};

export const ehDiagnosticoEm = (nome: string) => /diagn[oó]stico\s+em\b/i.test(nome);

export interface LinhaPlanilha {
  chave: string;
  nome: string;
  /** Abas em que a escola aparece. */
  abas: string[];
  plano: string | null;
  series: string | null;
  expansaoSeries: string | null;
  potencial: number | null;
  objetivo: string | null;
  acv: number | null;
  vencimentoAcv: Data | null;
  /** Vigência do contrato em anos (aba ACV). */
  vigencia: number | null;
  vencimentoCs: Data | null;
  faseTexto: string | null;
  pipeline: string | null;
  prioridade: string | null;
  usoTexto: string | null;
  avaliacao: string | null;
  classificacao: string | null;
  estrategia: string | null;
  proximaAcao: string | null;
  dataProximaAcao: string | null;
  observacoes: string | null;
  ultimaAtualizacao: Data | null;
  onboarding: { plataforma: boolean; embarque: boolean; formacao1: boolean; formacao2: boolean } | null;
  npsPrimeiro: number | null;
  /** Tabela de negociações do Dashboard. */
  novoAcv: number | null;
  acvAdicional: number | null;
  usoPct: number | null;
  tickets: number | null;
}

export interface Planilha {
  escolas: LinhaPlanilha[];
  /** Linhas que não viraram escola, com o motivo. */
  ignoradas: { aba: string; nome: string; motivo: string }[];
  usoIdeal: { flexivel: number; semestral: number; anual: number };
}

/** Linhas de uma aba a partir do cabeçalho, como objetos { cabeçalho: valor }. */
function linhas(ws: ExcelJS.Worksheet, linhaCabecalho: number, ate?: number): { n: number; v: Record<string, Valor>; bruto: Valor[] }[] {
  const cab = (ws.getRow(linhaCabecalho).values as ExcelJS.CellValue[]).map((x) => texto(valor(x)));
  const out: { n: number; v: Record<string, Valor>; bruto: Valor[] }[] = [];
  const ult = Math.min(ws.rowCount, ate ?? ws.rowCount);
  for (let n = linhaCabecalho + 1; n <= ult; n++) {
    const bruto = (ws.getRow(n).values as ExcelJS.CellValue[]).map((x) => valor(x));
    const v: Record<string, Valor> = {};
    cab.forEach((h, i) => {
      if (h && !(h in v)) v[h] = bruto[i] ?? null;
    });
    out.push({ n, v, bruto });
  }
  return out;
}

const aba = (wb: ExcelJS.Workbook, nome: string) => {
  const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === nome.toLowerCase());
  if (!ws) throw new Error(`A planilha não tem a aba "${nome}".`);
  return ws;
};

export function lerPlanilha(wb: ExcelJS.Workbook): Planilha {
  const porChave = new Map<string, LinhaPlanilha>();
  const ignoradas: Planilha["ignoradas"] = [];

  const escola = (nomeBruto: Valor, nomeAba: string): LinhaPlanilha | null => {
    const nome = texto(nomeBruto);
    if (!nome || /^total$/i.test(nome)) return null;
    if (ehDiagnosticoEm(nome)) {
      ignoradas.push({ aba: nomeAba, nome, motivo: "Diagnóstico EM é um produto da escola, não uma escola separada" });
      return null;
    }
    const chave = chaveEscola(nome);
    let e = porChave.get(chave);
    if (!e) {
      e = {
        chave,
        nome: NOME_PREFERIDO[chave] ?? nome.replace(/\s+/g, " "),
        abas: [],
        plano: null,
        series: null,
        expansaoSeries: null,
        potencial: null,
        objetivo: null,
        acv: null,
        vencimentoAcv: null,
        vigencia: null,
        vencimentoCs: null,
        faseTexto: null,
        pipeline: null,
        prioridade: null,
        usoTexto: null,
        avaliacao: null,
        classificacao: null,
        estrategia: null,
        proximaAcao: null,
        dataProximaAcao: null,
        observacoes: null,
        ultimaAtualizacao: null,
        onboarding: null,
        npsPrimeiro: null,
        novoAcv: null,
        acvAdicional: null,
        usoPct: null,
        tickets: null,
      };
      porChave.set(chave, e);
    }
    if (!e.abas.includes(nomeAba)) e.abas.push(nomeAba);
    return e;
  };

  // a aba estratégica primeiro: ela dá o nome de exibição quando não há nome preferido
  for (const { v } of linhas(aba(wb, "CS EStratégico"), 4)) {
    const e = escola(v["Escola"] ?? null, "CS EStratégico");
    if (!e) continue;
    e.plano = texto(v["Plano"] ?? null);
    e.faseTexto = texto(v["Fase atual"] ?? null);
    e.prioridade = texto(v["Prioridade"] ?? null);
    e.usoTexto = texto(v["Uso plataforma"] ?? null);
    e.avaliacao = texto(v["Avaliação qualitativa"] ?? null);
    e.classificacao = texto(v["Classificação da escola"] ?? null);
    e.pipeline = texto(v["Pipeline CS"] ?? null);
    e.vencimentoCs = data(v["Data Renovação"] ?? null);
    e.estrategia = texto(v["Estratégia de Renovação"] ?? null);
    e.proximaAcao = texto(v["Próxima Ação Pedagógica"] ?? null);
    e.dataProximaAcao = data(v["Data Próx. Ação Pedagógica"] ?? null) ?? texto(v["Data Próx. Ação Pedagógica"] ?? null);
    e.observacoes = texto(v["Observações"] ?? null);
    e.ultimaAtualizacao = data(v["Data última atualização"] ?? null);
  }

  for (const { v } of linhas(aba(wb, "ACV - Potencial"), 3)) {
    const e = escola(v["Escola"] ?? null, "ACV - Potencial");
    if (!e) continue;
    e.series = texto(v["Series"] ?? null)?.replace(/\s*,\s*/g, ", ") ?? null;
    e.expansaoSeries = texto(v["Expansão"] ?? null)?.replace(/\s*,\s*/g, ", ") ?? null;
    e.vencimentoAcv = data(v["Data Renovação"] ?? null);
    e.vigencia = numero(v["Vigencia_anos"] ?? null);
    e.acv = numero(v["ACV_Atual"] ?? null);
    e.potencial = numero(v["Potencial_Expansao"] ?? null);
    e.objetivo = texto(v["Objetivo"] ?? null);
  }

  for (const { v } of linhas(aba(wb, "Onboarding"), 3)) {
    const e = escola(v["Escola"] ?? null, "Onboarding");
    if (!e) continue;
    e.onboarding = {
      plataforma: sim(v["Plataforma_Ativa"] ?? null),
      embarque: sim(v["Embarque Concluido"] ?? null),
      formacao1: sim(v["Primeira Formacão Concluida"] ?? null),
      formacao2: sim(v["Segunda Formacão Concluida"] ?? null),
    };
  }

  for (const { v } of linhas(aba(wb, "Health"), 3)) {
    const e = escola(v["Escola"] ?? null, "Health");
    if (!e) continue;
    e.plano ??= texto(v["Plano"] ?? null);
    const u = numero(v["Uso Plataforma_%"] ?? null);
    // a planilha guarda 0,28 para 28%, mas alguns valores vêm como texto "53,4%"
    if (u != null) e.usoPct = typeof v["Uso Plataforma_%"] === "string" ? u : Math.round(u * 1000) / 10;
  }

  for (const { v } of linhas(aba(wb, "Tickets"), 3)) {
    const e = escola(v["Escola"] ?? null, "Tickets");
    if (e) e.tickets = numero(v["Quantidade"] ?? null);
  }

  // NPS: dois blocos lado a lado; o da direita (colunas J a M) é o "Primeiro NPS"
  for (const { bruto } of linhas(aba(wb, "NPS"), 3)) {
    const nome = bruto[10] ?? null;
    if (texto(bruto[11] ?? null) !== "Primeiro NPS") continue;
    const e = escola(nome, "NPS");
    if (e) e.npsPrimeiro = numero(bruto[12] ?? null);
  }

  // Dashboard: tabela "Negociações" (Escola, …, ACV Atual, Novo ACV, ACV adicional), até a linha de total
  const dash = wb.worksheets.find((w) => w.name.trim().toLowerCase() === "dashboard");
  if (dash) {
    let cab: Record<string, number> | null = null;
    for (let n = 1; n <= dash.rowCount; n++) {
      const r = (dash.getRow(n).values as ExcelJS.CellValue[]).map((x) => valor(x));
      if (!cab) {
        if (texto(r[1] ?? null) === "Escola" && r.some((x) => texto(x) === "ACV adicional"))
          cab = Object.fromEntries(r.map((x, i) => [texto(x) ?? "", i]).filter(([k]) => k));
        continue;
      }
      const nome = texto(r[1] ?? null);
      if (!nome || /^total/i.test(nome)) break;
      if (ehDiagnosticoEm(nome) || !porChave.has(chaveEscola(nome))) {
        ignoradas.push({ aba: "Dashboard", nome, motivo: "não está nas abas de cadastro" });
        continue;
      }
      const e = escola(nome, "Dashboard")!;
      e.novoAcv = numero(r[cab["Novo ACV"]!] ?? null);
      e.acvAdicional = numero(r[cab["ACV adicional"]!] ?? null);
    }
  }

  const config = new Map<string, number | null>();
  for (const { bruto } of linhas(aba(wb, "Config"), 3)) {
    const k = texto(bruto[1] ?? null);
    if (k) config.set(k.toLowerCase(), numero(bruto[2] ?? null));
  }
  const usoIdeal = {
    flexivel: config.get("uso_ideal flex") ?? 50,
    semestral: config.get("uso_ideal semestral") ?? 40,
    anual: config.get("uso_ideal anual") ?? 20,
  };

  // só é escola o que aparece numa aba de cadastro; o resto são listas de opções e legendas
  const CADASTRO = ["CS EStratégico", "ACV - Potencial", "Onboarding"];
  const escolas: LinhaPlanilha[] = [];
  for (const e of porChave.values()) {
    if (e.abas.some((x) => CADASTRO.includes(x))) escolas.push(e);
    else
      ignoradas.push({
        aba: e.abas.join(", "),
        nome: e.nome,
        motivo: "não aparece nas abas CS EStratégico, ACV - Potencial nem Onboarding",
      });
  }
  return { escolas: escolas.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")), ignoradas, usoIdeal };
}

// ---------------------------------------------------------------- conversão para o modelo

/** "Pipeline CS" da planilha → situação da renovação no painel. */
export function statusRenovacao(pipeline: string | null): StatusRenovacao | null {
  const p = (pipeline ?? "").trim().toLowerCase();
  if (!p) return null;
  if (p === "renovado") return "Renovado";
  if (p === "perdido" || p.includes("fechará as portas")) return "Não renovado";
  if (p === "aditivo enviado") return "Em assinatura";
  if (p === "em negociação") return "Em fechamento";
  if (p === "plano definido") return "Proposta enviada";
  return "Em aberto"; // Diagnosticado, Sem visibilidade, Em risco
}

export function fasePlanilha(faseTexto: string | null, status: StatusRenovacao | null): Fase {
  if (status === "Não renovado") return "Conclusão e renovação";
  if (/fase\s*1/i.test(faseTexto ?? "")) return "Implantação";
  return "Acompanhamento";
}

export function planoPainel(plano: string | null): string | null {
  return plano ? plano.replace(/flex[ií]vel/gi, "Flexível").replace(/\s*\/\s*/g, " / ") : null;
}

export function usoEsperado(plano: string | null, ideal: Planilha["usoIdeal"]): number | null {
  const p = (plano ?? "").toLowerCase();
  if (/flex/.test(p)) return ideal.flexivel;
  if (/semestral/.test(p)) return ideal.semestral;
  if (/anual/.test(p)) return ideal.anual;
  return null;
}

/** Escolas que não entram no ACV adicional (pedido de 03/12/2026: Maple Bear). */
export const SEM_ADICIONAL = new Set(["maple bear"]);

const reais = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).replace(/\s/g, " ");

export interface EscolaImportada {
  chave: string;
  nome: string;
  plano: string | null;
  series: string | null;
  acv: number | null;
  expansao: string | null;
  fase: Fase;
  adocaoOk: boolean;
  etapas: Etapa[];
  renovacao: { status: StatusRenovacao; vencimento: Data | null; novoAcv: number | null; acvAdicional: number | null } | null;
  saida: { motivo: "Outro"; obs: string } | null;
  uso: { progresso: number; esperado: number | null } | null;
  nps: number | null;
  interacao: { data: Data; resumo: string } | null;
  /** Avisos sobre esta escola (datas divergentes, campos sem data…). */
  avisos: string[];
}

export const PREFIXO_INTERACAO = "Importado da planilha de controle do CS.";

/** Soma anos a uma data AAAA-MM-DD (29/02 vira 28/02 em ano não bissexto). */
export function somarAnos(d: Data, anos: number): Data {
  const [a, m, dia] = d.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(a + anos, m - 1, dia));
  if (dt.getUTCMonth() !== m - 1) dt.setUTCDate(0);
  return dt.toISOString().slice(0, 10);
}

/**
 * Com `hoje`, uma renovação ainda aberta com data já passada é tratada como a data do ciclo anterior:
 * a data avança pela vigência do contrato (1 ano se a planilha não disser) até chegar a hoje ou depois.
 */
export function converter(l: LinhaPlanilha, ideal: Planilha["usoIdeal"], hoje?: Data): EscolaImportada {
  const avisos: string[] = [];
  const status = statusRenovacao(l.pipeline);
  const fase = fasePlanilha(l.faseTexto, status);
  let vencimento = l.vencimentoCs ?? l.vencimentoAcv;
  if (l.vencimentoCs && l.vencimentoAcv && l.vencimentoCs !== l.vencimentoAcv)
    avisos.push(`vencimento diferente nas abas: ${l.vencimentoCs} (CS EStratégico, usado) e ${l.vencimentoAcv} (ACV)`);
  if (hoje && vencimento && vencimento < hoje && status !== "Renovado" && status !== "Não renovado") {
    const passo = l.vigencia && l.vigencia > 0 ? Math.round(l.vigencia) : 1;
    const original = vencimento;
    while (vencimento < hoje) vencimento = somarAnos(vencimento, passo);
    avisos.push(`renovação aberta com data passada (${original}): vencimento avançado para ${vencimento}`);
  }

  const etapas: Etapa[] = [];
  if (fase === "Implantação" && l.onboarding) {
    if (l.onboarding.plataforma) etapas.push("passagem", "ambSol", "ambLib");
    if (l.onboarding.embarque) etapas.push("boasVindas", "kickoff");
    if (l.onboarding.formacao1) etapas.push("treinamento");
  }

  const exp: string[] = [];
  if (l.expansaoSeries) exp.push(`Séries para expandir: ${l.expansaoSeries}.`);
  if (l.potencial) exp.push(`Potencial: ${reais(l.potencial)}.`);
  if (l.objetivo) exp.push(`Objetivo: ${l.objetivo}.`);

  const partes: string[] = [];
  const campo = (rotulo: string, v: string | null) => v && partes.push(`${rotulo}: ${v.replace(/\s{2,}/g, " ").trim()}`);
  campo("Classificação", l.classificacao);
  campo("Prioridade", l.prioridade);
  campo("Situação na planilha", l.pipeline);
  campo("Uso da plataforma", l.usoTexto);
  campo("Avaliação qualitativa", l.avaliacao);
  campo("Estratégia de renovação", l.estrategia);
  campo("Próxima ação pedagógica", l.proximaAcao && l.dataProximaAcao ? `${l.proximaAcao} (${l.dataProximaAcao})` : l.proximaAcao);
  campo("Observações", l.observacoes);
  if (l.tickets) campo("Tickets", String(l.tickets));
  let interacao: EscolaImportada["interacao"] = null;
  if (partes.length) {
    if (l.ultimaAtualizacao) interacao = { data: l.ultimaAtualizacao, resumo: [PREFIXO_INTERACAO, ...partes].join("\n") };
    else avisos.push("anotações do CS sem data de última atualização: não viraram interação");
  }

  const esperado = usoEsperado(l.plano, ideal);
  return {
    chave: l.chave,
    nome: l.nome,
    plano: planoPainel(l.plano),
    series: l.series,
    acv: l.acv,
    expansao: exp.length ? exp.join(" ") : null,
    fase,
    adocaoOk: fase !== "Implantação",
    etapas,
    renovacao:
      status || vencimento || l.novoAcv != null || l.acvAdicional != null
        ? { status: status ?? "Em aberto", vencimento, novoAcv: l.novoAcv, acvAdicional: SEM_ADICIONAL.has(l.chave) ? null : l.acvAdicional }
        : null,
    saida: (l.pipeline ?? "").toLowerCase().includes("fechará as portas")
      ? { motivo: "Outro", obs: 'A escola vai encerrar as atividades (planilha de controle: "Colégio fechará as portas").' }
      : null,
    uso: l.usoPct != null ? { progresso: l.usoPct, esperado } : null,
    nps: l.npsPrimeiro,
    interacao,
    avisos,
  };
}
