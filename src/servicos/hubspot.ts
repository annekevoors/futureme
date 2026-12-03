/**
 * Sincronização com o HubSpot (seção 7.3), só leitura do lado do HubSpot.
 *
 * 1. lê os negócios (carga completa, incremental desde a última sincronização ou os ids do webhook);
 * 2. planeja com as regras puras de `src/domain/hubspot.ts` (seção 7.4);
 * 3. grava escolas novas e atualizações, cada escola numa transação com auditoria (quem = "hubspot");
 * 4. avisa o SSE e agenda o motor para as escolas que mudaram;
 * 5. registra a execução em `sincronizacao_hubspot`.
 *
 * As sincronizações são serializadas neste processo, para duas leituras simultâneas não criarem
 * a mesma escola duas vezes.
 */
import type { Tx } from "../db/client.js";
import { carregarEscola, type EscolaDoc } from "../db/escolas.js";
import type { Prisma } from "../db/generated/client.js";
import { FASE, STATUS_RENOVACAO, dataBanco, dataTexto, numero } from "../db/mapeamento.js";
import {
  negocioRelevante,
  planejarSync,
  type AtualizacaoHs,
  type EscolaHs,
  type NegocioHs,
  type NovaEscolaHs,
  type StatusRenovacao,
} from "../domain/index.js";
import type { Dono } from "../integrations/hubspot.js";
import { auditar, ErroApi, hoje, type Ator, type Deps } from "./base.js";

export const ATOR_HUBSPOT: Ator = { id: null, nome: "hubspot", papel: "sistema" };
export const SINCRONIZACOES_MANTIDAS = 500;
/** Margem da sincronização incremental, para não perder negócios alterados durante a anterior. */
const MARGEM_MS = 5 * 60_000;

export type TipoSync = "completa" | "incremental" | "webhook";

export interface ResultadoSync {
  id: string;
  tipo: TipoSync;
  lidos: number;
  novas: number;
  atualizadas: number;
  ignorados: number;
}

let fila: Promise<unknown> = Promise.resolve();

export function sincronizarHubspot(d: Deps, op: { tipo: TipoSync; por: string; dealIds?: string[] }): Promise<ResultadoSync> {
  const run = fila.then(() => executar(d, op));
  fila = run.catch(() => undefined);
  return run;
}

async function executar(d: Deps, op: { tipo: TipoSync; por: string; dealIds?: string[] }): Promise<ResultadoSync> {
  const cliente = d.hubspot;
  if (!cliente) throw new ErroApi(503, "O HubSpot não está configurado no servidor (falta HUBSPOT_TOKEN).");

  let tipo = op.tipo;
  let desde: Date | null = null;
  if (tipo === "incremental") {
    const ultima = await d.db.sincronizacaoHubspot.findFirst({
      where: { ok: true, tipo: { in: ["completa", "incremental"] } },
      orderBy: { inicio: "desc" },
    });
    if (ultima) desde = new Date(ultima.inicio.getTime() - MARGEM_MS);
    else tipo = "completa"; // nunca sincronizou: faz a carga completa
  }
  const reg = await d.db.sincronizacaoHubspot.create({ data: { tipo, por: op.por, desde, inicio: d.agora() } });

  try {
    const escolas = await escolasParaPlanejar(d);
    let negocios: NegocioHs[];
    if (tipo === "webhook") {
      const ligados = new Set(escolas.flatMap((e) => e.vinculos.map((v) => v.dealId)));
      negocios = (await cliente.lerNegocios(op.dealIds ?? [])).filter((n) => negocioRelevante(n) || ligados.has(n.id));
    } else {
      negocios = await cliente.buscarNegocios({ desde });
    }

    const dia = hoje(d);
    const plano = planejarSync(escolas, negocios, dia);
    const donoIds = [
      ...new Set(plano.atualizacoes.flatMap((a) => [a.campos.csDonoId, a.campos.vendedorDonoId]).filter((x): x is string => !!x)),
    ];
    const donos = donoIds.length ? await cliente.donos(donoIds) : new Map<string, Dono>();
    const usuarios = await usuariosDosDonos(d, plano.atualizacoes, donos);

    const ids = new Map<string, string>(); // ref da escola nova → id no banco
    for (const n of plano.novas) ids.set(n.ref, await criarEscolaHubspot(d, n));

    const porEscola = new Map<string, AtualizacaoHs[]>();
    for (const a of plano.atualizacoes) {
      const id = ids.get(a.escola) ?? a.escola;
      porEscola.set(id, [...(porEscola.get(id) ?? []), a]);
    }
    const novasIds = new Set(ids.values());
    let atualizadas = 0;
    for (const [id, lista] of porEscola) {
      const mudou = await aplicarAtualizacoes(d, id, lista, donos, usuarios);
      if (mudou && !novasIds.has(id)) atualizadas++;
      if (mudou || novasIds.has(id)) {
        d.eventos.emitir("escolas", id);
        d.agendarMotor(id);
      }
    }
    if (usuarios.criados) d.eventos.emitir("usuarios");

    const r: ResultadoSync = {
      id: reg.id,
      tipo,
      lidos: negocios.length,
      novas: plano.novas.length,
      atualizadas,
      ignorados: plano.ignorados.length,
    };
    await d.db.sincronizacaoHubspot.update({
      where: { id: reg.id },
      data: { fim: d.agora(), ok: true, lidos: r.lidos, novas: r.novas, atualizadas: r.atualizadas },
    });
    await podar(d);
    d.eventos.emitir("config");
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await d.db.sincronizacaoHubspot.update({ where: { id: reg.id }, data: { fim: d.agora(), ok: false, erros: [msg] } });
    await podar(d);
    throw e;
  }
}

async function podar(d: Deps) {
  const velhas = await d.db.sincronizacaoHubspot.findMany({
    orderBy: { inicio: "desc" },
    skip: SINCRONIZACOES_MANTIDAS,
    select: { id: true },
  });
  if (velhas.length) await d.db.sincronizacaoHubspot.deleteMany({ where: { id: { in: velhas.map((v) => v.id) } } });
}

/** Todas as escolas (inclusive as excluídas, para não recriá-las) no formato do planejador. */
async function escolasParaPlanejar(d: Deps): Promise<EscolaHs[]> {
  const rows = await d.db.escola.findMany({
    include: {
      hubspot: true,
      etapas: { where: { etapa: "passagem" } },
      renovacoes: { orderBy: { criadaEm: "desc" }, take: 1 },
      saida: true,
    },
  });
  return rows.map((r) => ({
    id: r.id,
    nome: r.nome,
    acv: numero(r.acv),
    dataAssinatura: dataTexto(r.dataAssinatura),
    passagem: dataTexto(r.etapas[0]?.feitaEm),
    renovacaoStatus: (r.renovacoes[0] ? STATUS_RENOVACAO.paraTexto(r.renovacoes[0].status) : null) as StatusRenovacao | null,
    saidaEm: dataTexto(r.saida?.em),
    vinculos: r.hubspot.map((h) => ({ dealId: h.dealId, pipeline: h.pipelineId, empresaId: h.companyId })),
    excluida: !!r.excluidaEm,
  }));
}

/**
 * O dono do negócio de CS vira o CS responsável, ligado a `usuario.hubspot_owner_id`. Procura o
 * usuário pelo owner id e depois pelo e-mail; se não existir, cria (papel cs), como faria o
 * primeiro login. Donos de negócios comerciais não viram usuários: só o nome vai para `vendedor`.
 */
async function usuariosDosDonos(d: Deps, atualizacoes: AtualizacaoHs[], donos: Map<string, Dono>) {
  const porDono = new Map<string, string>();
  let criados = 0;
  const csIds = [...new Set(atualizacoes.map((a) => a.campos.csDonoId).filter((x): x is string => !!x))];
  for (const ownerId of csIds) {
    const dono = donos.get(ownerId);
    let u = await d.db.usuario.findUnique({ where: { hubspotOwnerId: ownerId } });
    if (!u && dono?.email) {
      u = await d.db.usuario.findUnique({ where: { email: dono.email } });
      if (u && !u.hubspotOwnerId) u = await d.db.usuario.update({ where: { id: u.id }, data: { hubspotOwnerId: ownerId } });
    }
    if (!u && dono?.email) {
      u = await d.db.usuario.create({ data: { nome: dono.nome ?? dono.email, email: dono.email, papel: "cs", hubspotOwnerId: ownerId } });
      await auditar(d.db, ATOR_HUBSPOT, "usuario", u.id, null, { nome: u.nome, email: u.email, papel: u.papel, hubspotOwnerId: ownerId });
      criados++;
    }
    if (u) porDono.set(ownerId, u.id);
  }
  return { porDono, criados };
}

/** Documento para auditoria, sem o carimbo de sincronização (muda a cada leitura). */
const paraAuditoria = (doc: EscolaDoc) => {
  const { hubspot, ...resto } = doc;
  if (!hubspot) return resto;
  const { sincronizadoEm: _s, ...h } = hubspot as typeof hubspot & { sincronizadoEm?: unknown };
  return { ...resto, hubspot: h };
};

async function criarEscolaHubspot(d: Deps, n: NovaEscolaHs): Promise<string> {
  return d.db.$transaction(async (tx) => {
    const e = await tx.escola.create({
      data: {
        nome: n.nome,
        origem: "hubspot",
        dataAssinatura: dataBanco(n.dataAssinatura),
        acv: n.acv,
        fase: FASE.paraEnum(n.fase)!,
        faseDesde: dataBanco(n.faseDesde),
        adocaoOk: n.adocaoOk,
      },
    });
    const etapas = Object.entries(n.etapas).map(([etapa, data]) => ({
      escolaId: e.id,
      etapa: etapa as never,
      feitaEm: dataBanco(data)!,
      feitaPor: "hubspot",
    }));
    if (etapas.length) await tx.etapaFeita.createMany({ data: etapas });
    if (n.renovacaoStatus) await tx.renovacao.create({ data: { escolaId: e.id, status: STATUS_RENOVACAO.paraEnum(n.renovacaoStatus)! } });
    if (n.saidaEm) await tx.saida.create({ data: { escolaId: e.id, em: dataBanco(n.saidaEm) } });
    const doc = (await carregarEscola(tx, e.id))!.doc;
    await auditar(tx, ATOR_HUBSPOT, "escola", e.id, null, paraAuditoria(doc));
    return e.id;
  });
}

/** Aplica as atualizações de uma escola numa transação. Devolve se algo mudou (fora o carimbo). */
async function aplicarAtualizacoes(
  d: Deps,
  id: string,
  lista: AtualizacaoHs[],
  donos: Map<string, Dono>,
  usuarios: { porDono: Map<string, string> },
): Promise<boolean> {
  return d.db.$transaction(async (tx) => {
    const antes = await carregarEscola(tx, id);
    if (!antes) return false;
    for (const a of lista) await aplicar(tx, d, id, a, donos, usuarios.porDono);
    const depois = (await carregarEscola(tx, id))!;
    const [x, y] = [paraAuditoria(antes.doc), paraAuditoria(depois.doc)];
    if (JSON.stringify(x) === JSON.stringify(y)) return false;
    await auditar(tx, ATOR_HUBSPOT, "escola", id, x, y);
    return true;
  });
}

async function aplicar(tx: Tx, d: Deps, id: string, a: AtualizacaoHs, donos: Map<string, Dono>, porDono: Map<string, string>) {
  const n = a.negocio;
  const vinculo = {
    pipelineId: n.pipeline ?? "",
    etapaId: n.etapa,
    nomeNegocio: n.nome,
    ehPrincipal: a.ehCs,
    companyId: n.empresaId,
    atualizadoNoHubspot: n.modificado ? new Date(n.modificado) : null,
    sincronizadoEm: d.agora(),
  };
  await tx.escolaHubspot.upsert({
    where: { escolaId_dealId: { escolaId: id, dealId: n.id } },
    create: { escolaId: id, dealId: n.id, ...vinculo },
    update: vinculo,
  });

  const c = a.campos;
  const data: Prisma.EscolaUncheckedUpdateInput = {};
  if (c.nome !== undefined) data.nome = c.nome;
  if (c.acv !== undefined) data.acv = c.acv;
  if (c.dataAssinatura !== undefined) data.dataAssinatura = dataBanco(c.dataAssinatura);
  if (c.csDonoId && porDono.has(c.csDonoId)) data.csResponsavelId = porDono.get(c.csDonoId)!;
  if (c.vendedorDonoId) {
    const nome = donos.get(c.vendedorDonoId)?.nome;
    if (nome) data.vendedor = nome;
  }
  if (Object.keys(data).length) await tx.escola.update({ where: { id }, data });

  if (c.passagem)
    await tx.etapaFeita.upsert({
      where: { escolaId_etapa: { escolaId: id, etapa: "passagem" } },
      create: { escolaId: id, etapa: "passagem", feitaEm: dataBanco(c.passagem)!, feitaPor: "hubspot" },
      update: {},
    });

  if (c.renovacaoStatus) {
    const status = STATUS_RENOVACAO.paraEnum(c.renovacaoStatus)!;
    const atual = await tx.renovacao.findFirst({ where: { escolaId: id }, orderBy: { criadaEm: "desc" } });
    if (atual) await tx.renovacao.update({ where: { id: atual.id }, data: { status } });
    else await tx.renovacao.create({ data: { escolaId: id, status } });
  }
  if (c.saidaEm) {
    const s = await tx.saida.findUnique({ where: { escolaId: id } });
    if (!s) await tx.saida.create({ data: { escolaId: id, em: dataBanco(c.saidaEm) } });
    else if (!s.em) await tx.saida.update({ where: { escolaId: id }, data: { em: dataBanco(c.saidaEm) } });
  }
}

// ---------------------------------------------------------------- status

export interface StatusHubspot {
  configurado: boolean;
  webhook: boolean;
  ultimaSync: string | null;
  negocios: number | null;
  ultima: {
    inicio: string;
    fim: string | null;
    tipo: string;
    por: string;
    ok: boolean;
    lidos: number;
    novas: number;
    atualizadas: number;
    erros: unknown;
  } | null;
  erros: { em: string; tipo: string; erros: unknown }[];
}

export async function statusHubspot(d: Deps): Promise<StatusHubspot> {
  const [ultima, ultimaOk, ultimaCompleta, erros] = await Promise.all([
    d.db.sincronizacaoHubspot.findFirst({ orderBy: { inicio: "desc" } }),
    d.db.sincronizacaoHubspot.findFirst({ where: { ok: true }, orderBy: { inicio: "desc" } }),
    d.db.sincronizacaoHubspot.findFirst({ where: { ok: true, tipo: "completa" }, orderBy: { inicio: "desc" } }),
    d.db.sincronizacaoHubspot.findMany({ where: { ok: false, fim: { not: null } }, orderBy: { inicio: "desc" }, take: 10 }),
  ]);
  return {
    configurado: !!d.hubspot,
    webhook: !!d.cfg.HUBSPOT_CLIENT_SECRET,
    ultimaSync: (ultimaOk?.fim ?? ultimaOk?.inicio)?.toISOString() ?? null,
    negocios: ultimaCompleta?.lidos ?? null,
    ultima: ultima
      ? {
          inicio: ultima.inicio.toISOString(),
          fim: ultima.fim?.toISOString() ?? null,
          tipo: ultima.tipo,
          por: ultima.por,
          ok: ultima.ok,
          lidos: ultima.lidos,
          novas: ultima.novas,
          atualizadas: ultima.atualizadas,
          erros: ultima.erros,
        }
      : null,
    erros: erros.map((e) => ({ em: e.inicio.toISOString(), tipo: e.tipo, erros: e.erros })),
  };
}
