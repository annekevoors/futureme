/**
 * Regras de importação do HubSpot (seção 7.4), como funções puras.
 *
 * `planejarSync` recebe as escolas como estão no banco e os negócios lidos do HubSpot e devolve
 * o que fazer: escolas novas e atualizações. Quem grava é `src/servicos/hubspot.ts`.
 * Portado da função `hubSync` do front end, com a melhoria da busca pela empresa associada.
 */
import { days } from "./datas.js";
import { ETAPAS, type Data, type Etapa, type Fase, type StatusRenovacao } from "./modelo.js";

export const HS_PORTAL = "23659867";
/** Pipeline de CS (SUP Jornada do Futuro): o negócio daqui é o principal da escola. */
export const HS_PIPELINE_CS = "46696500";
/** Estágios "Contrato assinado" dos pipelines comerciais (Comercial Escolas e Grandes contas). */
export const HS_ASSINADO = ["168964269", "168899661"] as const;
export const HS_RENOVADO = "103948306";
export const HS_NAO_RENOVADO = "1219677090";
/** Estágios que levam a escola nova para Implantação (se o negócio tiver até 120 dias). */
export const HS_IMPLANTACAO = ["168964269", "168899661", "103948303", "103948304", "103948305"] as const;
/** Negócio criado há mais que isso nunca entra como Implantação (escolas da base paradas em "Embarque pedagógico"). */
export const HS_DIAS_RECENTE = 120;

export const HS_ETAPA: Record<string, string> = {
  "168964269": "Contrato assinado (Comercial)",
  "168899661": "Contrato assinado (Grandes contas)",
  "103948303": "Escolas nova/base",
  "103948304": "Agendamento Embarque",
  "103948305": "Embarque pedagógico",
  "159323564": "Reunião bimestral 1",
  "1219677088": "Formação complementar",
  "96399428": "Reunião bimestral 2",
  "96499278": "Acompanhamento professores",
  "96499276": "Reunião bimestral 3",
  "1219677089": "Acompanhamento",
  "100023336": "Reunião bimestral 4",
  "103948306": "Renovado",
  "1219677090": "Não renovado",
};

export const hsUrl = (dealId: string) => `https://app.hubspot.com/contacts/${HS_PORTAL}/record/0-3/${encodeURIComponent(dealId)}`;

/** Nome do negócio sem as etiquetas `[...]`, os anos 20xx e as vírgulas sobrando. */
export function hsNome(n: string | null | undefined): string {
  const s = String(n ?? "");
  return (
    s
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/\b20\d\d\b/g, " ")
      .replace(/(,\s*)+$/, "")
      .replace(/\s+/g, " ")
      .replace(/^[\s,–-]+|[\s,–-]+$/g, "")
      .trim() || s.trim()
  );
}

/** Chave para juntar pelo nome: texto antes da primeira vírgula, sem acentos, em minúsculas. */
export function hsChave(n: string | null | undefined): string {
  return hsNome(n)
    .split(",")[0]!
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Data `AAAA-MM-DD` de um valor do HubSpot (ISO ou data). */
export const hsData = (v: string | null | undefined): Data | null => (v ? String(v).slice(0, 10) : null);

export interface NegocioHs {
  id: string;
  nome: string | null;
  /** amount_in_home_currency */
  valor: number | null;
  fechamento: string | null;
  criacao: string | null;
  donoId: string | null;
  etapa: string | null;
  pipeline: string | null;
  modificado: string | null;
  /** Empresa associada (a principal, se houver mais de uma). */
  empresaId: string | null;
}

/** O que o planejador precisa saber de cada escola já gravada. */
export interface EscolaHs {
  id: string;
  nome: string | null;
  acv: number | null;
  dataAssinatura: Data | null;
  passagem: Data | null;
  renovacaoStatus: StatusRenovacao | null;
  saidaEm: Data | null;
  /** Negócios ligados, com o pipeline e a empresa de cada um. */
  vinculos: { dealId: string; pipeline: string | null; empresaId: string | null }[];
  excluida?: boolean;
}

export interface NovaEscolaHs {
  /** Referência provisória ("hs-<dealId>") até a escola ganhar id no banco. */
  ref: string;
  nome: string;
  dataAssinatura: Data | null;
  acv: number | null;
  fase: Fase;
  faseDesde: Data;
  etapas: Partial<Record<Etapa, Data>>;
  adocaoOk: boolean;
  renovacaoStatus: StatusRenovacao | null;
  saidaEm: Data | null;
}

export interface AtualizacaoHs {
  /** Id da escola, ou a `ref` de uma escola nova deste mesmo plano. */
  escola: string;
  negocio: NegocioHs;
  /** O negócio é do pipeline de CS (é o principal da escola). */
  ehCs: boolean;
  campos: {
    nome?: string;
    acv?: number;
    dataAssinatura?: Data;
    /** Dono do negócio de CS: vira o CS responsável (sempre sobrescreve). */
    csDonoId?: string;
    /** Dono do negócio comercial: vai para `vendedor`, nunca para CS. */
    vendedorDonoId?: string;
    passagem?: Data;
    renovacaoStatus?: StatusRenovacao;
    saidaEm?: Data;
  };
}

export interface PlanoSync {
  novas: NovaEscolaHs[];
  atualizacoes: AtualizacaoHs[];
  /** Negócios ignorados porque só estão ligados a escolas excluídas no painel. */
  ignorados: string[];
}

export const ehNegocioCs = (n: Pick<NegocioHs, "pipeline">) => n.pipeline === HS_PIPELINE_CS;

/** O negócio interessa ao painel: pipeline de CS ou contrato assinado num pipeline comercial. */
export const negocioRelevante = (n: Pick<NegocioHs, "pipeline" | "etapa">) =>
  ehNegocioCs(n) || (HS_ASSINADO as readonly string[]).includes(n.etapa ?? "");

/** Data de assinatura: `closedate` do negócio; se não houver, a `createdate`. */
export const assinaturaDoNegocio = (n: NegocioHs) => hsData(n.fechamento) ?? hsData(n.criacao);

/** Fase inicial de uma escola nova (seção 7.2), com a exceção dos negócios de mais de 120 dias. */
export function faseInicial(n: NegocioHs, hoje: Data): Fase {
  const etapa = n.etapa ?? "";
  if (etapa === HS_RENOVADO || etapa === HS_NAO_RENOVADO) return "Conclusão e renovação";
  const base = hsData(n.criacao) ?? assinaturaDoNegocio(n) ?? hoje;
  const recente = (days(base, hoje) ?? 0) <= HS_DIAS_RECENTE;
  return (HS_IMPLANTACAO as readonly string[]).includes(etapa) && recente ? "Implantação" : "Acompanhamento";
}

const valorAcv = (n: NegocioHs) => (n.valor != null && Number.isFinite(n.valor) && n.valor !== 0 ? Math.round(n.valor) : null);

/**
 * Planeja a sincronização. Ordem: negócios comerciais primeiro e depois os de CS, para o de CS
 * ter a palavra final. Para cada negócio, a escola é encontrada:
 * 1. pelo negócio já ligado (pode haver mais de uma escola: todas recebem a atualização);
 * 2. pela empresa associada;
 * 3. pela chave do nome.
 * Em 2 e 3 só se junta negócio comercial com negócio de CS: a escola candidata não pode já ter um
 * negócio do mesmo tipo (dois negócios do mesmo pipeline nunca são unidos).
 */
export function planejarSync(escolas: EscolaHs[], negocios: NegocioHs[], hoje: Data): PlanoSync {
  interface Estado {
    e: EscolaHs | null;
    cs: boolean;
    com: boolean;
    excluida: boolean;
    nome: string | null;
    acv: number | null;
    dataAssinatura: Data | null;
    passagem: Data | null;
    renovacaoStatus: StatusRenovacao | null;
    saidaEm: Data | null;
  }
  const est = new Map<string, Estado>();
  const porNegocio = new Map<string, string[]>();
  const porEmpresa = new Map<string, string[]>();
  const porChave = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, k: string | null | undefined, id: string) => {
    if (!k) return;
    const l = m.get(k) ?? [];
    if (!l.includes(id)) l.push(id);
    m.set(k, l);
  };

  for (const e of escolas) {
    est.set(e.id, {
      e,
      cs: e.vinculos.some((v) => v.pipeline === HS_PIPELINE_CS),
      com: e.vinculos.some((v) => v.pipeline !== HS_PIPELINE_CS),
      excluida: !!e.excluida,
      nome: e.nome,
      acv: e.acv,
      dataAssinatura: e.dataAssinatura,
      passagem: e.passagem,
      renovacaoStatus: e.renovacaoStatus,
      saidaEm: e.saidaEm,
    });
    for (const v of e.vinculos) {
      add(porNegocio, v.dealId, e.id);
      if (!e.excluida) add(porEmpresa, v.empresaId, e.id);
    }
    if (!e.excluida) add(porChave, hsChave(e.nome), e.id);
  }

  const ordem = [...negocios].sort((a, b) => Number(ehNegocioCs(a)) - Number(ehNegocioCs(b)));
  const plano: PlanoSync = { novas: [], atualizacoes: [], ignorados: [] };

  for (const n of ordem) {
    const cs = ehNegocioCs(n);
    const livre = (id: string) => {
      const s = est.get(id)!;
      return !s.excluida && !(cs ? s.cs : s.com);
    };
    let alvos: string[];
    const ligados = porNegocio.get(n.id);
    if (ligados) {
      alvos = ligados.filter((id) => !est.get(id)!.excluida);
      if (!alvos.length) {
        plano.ignorados.push(n.id);
        continue;
      }
    } else {
      alvos = (porEmpresa.get(n.empresaId ?? "") ?? []).filter(livre).slice(0, 1);
      if (!alvos.length) alvos = (porChave.get(hsChave(n.nome)) ?? []).filter(livre).slice(0, 1);
    }

    if (!alvos.length) {
      const ref = `hs-${n.id}`;
      const ass = assinaturaDoNegocio(n);
      const fase = faseInicial(n, hoje);
      const etapas: Partial<Record<Etapa, Data>> = {};
      if (cs && hsData(n.criacao)) etapas.passagem = hsData(n.criacao)!;
      // escolas que já estavam na base: todas as etapas feitas na assinatura, sem alertas falsos
      if (fase !== "Implantação" && ass) for (const s of ETAPAS) etapas[s.k] ??= ass;
      const renovacaoStatus: StatusRenovacao | null =
        n.etapa === HS_RENOVADO ? "Renovado" : n.etapa === HS_NAO_RENOVADO ? "Não renovado" : null;
      const nova: NovaEscolaHs = {
        ref,
        nome: hsNome(n.nome),
        dataAssinatura: ass,
        acv: valorAcv(n),
        fase,
        faseDesde: hoje,
        etapas,
        adocaoOk: fase !== "Implantação",
        renovacaoStatus,
        saidaEm: renovacaoStatus === "Não renovado" ? (hsData(n.modificado) ?? hoje) : null,
      };
      plano.novas.push(nova);
      est.set(ref, {
        e: null,
        cs: false,
        com: false,
        excluida: false,
        nome: nova.nome,
        acv: nova.acv,
        dataAssinatura: nova.dataAssinatura,
        passagem: etapas.passagem ?? null,
        renovacaoStatus,
        saidaEm: nova.saidaEm,
      });
      add(porChave, hsChave(n.nome), ref);
      alvos = [ref];
    }

    for (const id of alvos) {
      const s = est.get(id)!;
      add(porNegocio, n.id, id);
      add(porEmpresa, n.empresaId, id);
      if (cs) s.cs = true;
      else s.com = true;

      const c: AtualizacaoHs["campos"] = {};
      // nome, ACV e assinatura são do painel: o HubSpot só preenche o que estiver vazio
      if (!s.nome?.trim() && n.nome) c.nome = s.nome = hsNome(n.nome);
      const acv = valorAcv(n);
      if (s.acv == null && acv != null) c.acv = s.acv = acv;
      const ass = assinaturaDoNegocio(n);
      if (!s.dataAssinatura && ass) c.dataAssinatura = s.dataAssinatura = ass;
      if (n.donoId) {
        if (cs) c.csDonoId = n.donoId;
        else c.vendedorDonoId = n.donoId;
      }
      if (cs && !s.passagem) c.passagem = s.passagem = hsData(n.criacao) ?? hoje;
      if (n.etapa === HS_RENOVADO && s.renovacaoStatus !== "Renovado") c.renovacaoStatus = s.renovacaoStatus = "Renovado";
      if (n.etapa === HS_NAO_RENOVADO && s.renovacaoStatus !== "Não renovado") {
        c.renovacaoStatus = s.renovacaoStatus = "Não renovado";
        if (!s.saidaEm) c.saidaEm = s.saidaEm = hoje;
      }
      plano.atualizacoes.push({ escola: id, negocio: n, ehCs: cs, campos: c });
    }
  }
  return plano;
}
