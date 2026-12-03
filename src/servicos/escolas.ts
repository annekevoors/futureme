/**
 * Escritas nas escolas. Toda operação:
 * 1. roda numa transação e aplica as transições do domínio (seção 5.1);
 * 2. grava auditoria com o antes/depois do documento;
 * 3. avisa o SSE e agenda o motor para a escola.
 */
import { addD, mudarFase, mudarStatusRenovacao, pd, registrarEtapa, type Etapa, type Fase } from "../domain/index.js";
import type { Tx } from "../db/client.js";
import { carregarEscola, comHealth, type EscolaDoc } from "../db/escolas.js";
import type { Prisma } from "../db/generated/client.js";
import {
  FASE,
  MOTIVO_SAIDA,
  ORGANIZACAO,
  PAPEL_PESSOA,
  PLANTAO,
  PONTO_FOCAL,
  STATUS_RENOVACAO,
  dataBanco,
  type ChavePessoa,
} from "../db/mapeamento.js";
import { auditar, ctxAtual, ErroApi, hoje, type Ator, type Deps } from "./base.js";

/** Campos que vêm do HubSpot e não podem ser editados numa escola ligada a um negócio. */
/**
 * Campos que o HubSpot sempre sobrescreve (seção 7.4): o CS responsável (dono do negócio de CS)
 * e o vendedor (dono do negócio comercial). Nome, ACV e assinatura o HubSpot só preenche quando
 * estão vazios; depois quem manda é o painel, então eles continuam editáveis.
 */
export const CAMPOS_HUBSPOT = ["cs", "csId", "vendedor"] as const;

type Alteracao = (tx: Tx, antes: EscolaDoc) => Promise<void>;

/** Roda uma alteração com auditoria, SSE e motor. Devolve o documento atualizado, com o Health Score. */
async function alterar(d: Deps, ator: Ator, id: string, tabela: string, fn: Alteracao): Promise<EscolaDoc> {
  const depois = await d.db.$transaction(async (tx) => {
    const antes = await carregarEscola(tx, id);
    if (!antes) throw new ErroApi(404, "Escola não encontrada.");
    await fn(tx, antes.doc);
    const novo = (await carregarEscola(tx, id))!;
    await auditar(tx, ator, tabela, id, antes.doc, novo.doc);
    return novo;
  });
  d.eventos.emitir("escolas", id);
  d.agendarMotor(id);
  return comHealth(depois, await ctxAtual(d));
}

const segunda = (dia: string) => addD(dia, -((pd(dia)!.getUTCDay() + 6) % 7));

// ---------------------------------------------------------------- criar e excluir

export interface NovaEscola {
  nome: string;
  motivo: "piloto" | "cortesia" | "teste";
  dataAssinatura?: string | null;
  csId?: string | null;
  plano?: string | null;
  fase?: Fase;
  acv?: number | null;
}

export async function criarEscola(d: Deps, ator: Ator, n: NovaEscola): Promise<EscolaDoc> {
  const h = hoje(d);
  const id = await d.db.$transaction(async (tx) => {
    const e = await tx.escola.create({
      data: {
        nome: n.nome,
        origem: "manual",
        motivoManual: n.motivo,
        dataAssinatura: dataBanco(n.dataAssinatura),
        csResponsavelId: n.csId || null,
        plano: n.plano || null,
        acv: n.acv ?? null,
        fase: FASE.paraEnum(n.fase ?? "Implantação") ?? "implantacao",
        faseDesde: dataBanco(h),
      },
    });
    const doc = (await carregarEscola(tx, e.id))!.doc;
    await auditar(tx, ator, "escola", e.id, null, doc);
    return e.id;
  });
  d.eventos.emitir("escolas", id);
  d.agendarMotor(id);
  return comHealth((await carregarEscola(d.db, id))!, await ctxAtual(d));
}

/** Exclusão lógica (admin). As tarefas abertas da escola deixam de aparecer. */
export async function excluirEscola(d: Deps, ator: Ator, id: string): Promise<void> {
  await d.db.$transaction(async (tx) => {
    const r = await tx.escola.updateMany({ where: { id, excluidaEm: null }, data: { excluidaEm: d.agora() } });
    if (!r.count) throw new ErroApi(404, "Escola não encontrada.");
    await auditar(tx, ator, "escola", id, { excluida: false }, { excluida: true });
  });
  d.eventos.emitir("escolas", id);
  d.eventos.emitir("tarefas");
}

// ---------------------------------------------------------------- campos da escola

export interface PatchEscola {
  nome?: string;
  dataAssinatura?: string | null;
  csId?: string | null;
  vendedor?: string | null;
  acv?: number | null;
  plano?: string | null;
  series?: string | null;
  alunosContratados?: number | null;
  fase?: Fase;
  objetivos?: string | null;
  passagemTexto?: string | null;
  expansao?: string | null;
  pontoFocalStatus?: string | null;
  trocaEm?: string | null;
  chamadoRecorrente?: boolean;
  adocaoOk?: boolean;
}

export function patchEscola(d: Deps, ator: Ator, id: string, p: PatchEscola): Promise<EscolaDoc> {
  return alterar(d, ator, id, "escola", async (tx, antes) => {
    if (antes.hubspot) {
      const bloqueados = CAMPOS_HUBSPOT.filter((k) => k in p);
      if (bloqueados.length)
        throw new ErroApi(
          409,
          `Estes campos vêm do HubSpot e só podem ser corrigidos lá: ${bloqueados.join(", ")}. Depois, use Atualizar HubSpot.`,
        );
    }
    const data: Prisma.EscolaUncheckedUpdateInput = {};
    if (p.nome !== undefined) data.nome = p.nome;
    if (p.dataAssinatura !== undefined) data.dataAssinatura = dataBanco(p.dataAssinatura);
    if (p.csId !== undefined) data.csResponsavelId = p.csId;
    if (p.vendedor !== undefined) data.vendedor = p.vendedor;
    if (p.acv !== undefined) data.acv = p.acv;
    for (const k of ["plano", "series", "objetivos", "passagemTexto", "expansao"] as const) if (p[k] !== undefined) data[k] = p[k];
    if (p.alunosContratados !== undefined) data.alunosContratados = p.alunosContratados;
    if (p.trocaEm !== undefined) data.trocaEm = dataBanco(p.trocaEm);
    if (p.chamadoRecorrente !== undefined) data.chamadoRecorrente = p.chamadoRecorrente;
    if (p.adocaoOk !== undefined) data.adocaoOk = p.adocaoOk;
    if (p.pontoFocalStatus !== undefined) {
      const v = PONTO_FOCAL.paraEnum(p.pontoFocalStatus === "Em transição" ? "Em troca" : p.pontoFocalStatus);
      if (p.pontoFocalStatus && !v) throw new ErroApi(400, "Situação do ponto focal inválida.");
      data.pontoFocalStatus = v;
    }
    if (p.fase !== undefined && p.fase !== antes.fase) {
      const a = mudarFase(antes, p.fase, hoje(d));
      data.fase = FASE.paraEnum(a.fase)!;
      data.faseDesde = dataBanco(a.faseDesde);
    }
    await tx.escola.update({ where: { id }, data });
  });
}

// ---------------------------------------------------------------- etapas

export function marcarEtapa(d: Deps, ator: Ator, id: string, etapa: Etapa | "kickoffAgendado", data: string | null): Promise<EscolaDoc> {
  return alterar(d, ator, id, "etapa_implantacao", async (tx, antes) => {
    const a = registrarEtapa(antes, etapa, data, hoje(d));
    if (data)
      await tx.etapaFeita.upsert({
        where: { escolaId_etapa: { escolaId: id, etapa } },
        create: { escolaId: id, etapa, feitaEm: dataBanco(data)!, feitaPor: ator.nome },
        update: { feitaEm: dataBanco(data)!, feitaPor: ator.nome },
      });
    else await tx.etapaFeita.deleteMany({ where: { escolaId: id, etapa } });
    if (a.fase) await tx.escola.update({ where: { id }, data: { fase: FASE.paraEnum(a.fase)!, faseDesde: dataBanco(a.faseDesde) } });
  });
}

// ---------------------------------------------------------------- pessoas, calendário e pausas

export function salvarPessoa(
  d: Deps,
  ator: Ator,
  id: string,
  chave: ChavePessoa,
  p: { nome?: string | null; contato?: string | null },
): Promise<EscolaDoc> {
  const papel = PAPEL_PESSOA[chave];
  return alterar(d, ator, id, "pessoa", async (tx) => {
    await tx.pessoa.upsert({
      where: { escolaId_papel: { escolaId: id, papel } },
      create: { escolaId: id, papel, nome: p.nome ?? null, contato: p.contato ?? null },
      update: { ...(p.nome !== undefined ? { nome: p.nome } : {}), ...(p.contato !== undefined ? { contato: p.contato } : {}) },
    });
  });
}

export interface PatchCalendario {
  inicioAulas?: string | null;
  primeiraAulaAgendada?: string | null;
  decisaoParceiros?: string | null;
  fimAulas?: string | null;
  organizacao?: string | null;
  plantao?: string | null;
}

export function salvarCalendario(d: Deps, ator: Ator, id: string, p: PatchCalendario): Promise<EscolaDoc> {
  return alterar(d, ator, id, "calendario", async (tx) => {
    const data: Prisma.CalendarioUncheckedUpdateInput = {};
    for (const k of ["inicioAulas", "primeiraAulaAgendada", "decisaoParceiros", "fimAulas"] as const)
      if (p[k] !== undefined) data[k] = dataBanco(p[k]);
    if (p.organizacao !== undefined) data.organizacao = ORGANIZACAO.paraEnum(p.organizacao);
    if (p.plantao !== undefined) data.plantao = PLANTAO.paraEnum(p.plantao);
    await tx.calendario.upsert({
      where: { escolaId: id },
      create: { ...(data as Prisma.CalendarioUncheckedCreateInput), escolaId: id },
      update: data,
    });
  });
}

export interface PausaIn {
  de: string | null;
  ate: string | null;
  desc?: string | null;
}

/** Substitui a lista inteira de pausas (como o front end edita). */
export function substituirPausas(d: Deps, ator: Ator, id: string, pausas: PausaIn[]): Promise<EscolaDoc> {
  return alterar(d, ator, id, "pausa_letiva", async (tx) => {
    await tx.pausaLetiva.deleteMany({ where: { escolaId: id } });
    // linhas ainda sem as duas datas ficam só no navegador até serem preenchidas
    const completas = pausas.filter((p) => p.de && p.ate);
    if (completas.length)
      await tx.pausaLetiva.createMany({
        data: completas.map((p) => ({ escolaId: id, de: dataBanco(p.de)!, ate: dataBanco(p.ate)!, descricao: p.desc ?? null })),
      });
  });
}

export function adicionarPausa(d: Deps, ator: Ator, id: string, p: PausaIn): Promise<EscolaDoc> {
  if (!p.de || !p.ate) throw new ErroApi(400, "Informe as datas de início e fim da pausa.");
  return alterar(d, ator, id, "pausa_letiva", async (tx) => {
    await tx.pausaLetiva.create({ data: { escolaId: id, de: dataBanco(p.de)!, ate: dataBanco(p.ate)!, descricao: p.desc ?? null } });
  });
}

export function removerPausa(d: Deps, ator: Ator, id: string, pausaId: string): Promise<EscolaDoc> {
  return alterar(d, ator, id, "pausa_letiva", async (tx) => {
    const r = await tx.pausaLetiva.deleteMany({ where: { id: pausaId, escolaId: id } });
    if (!r.count) throw new ErroApi(404, "Pausa não encontrada.");
  });
}

// ---------------------------------------------------------------- uso e pesquisas

export interface UsoIn {
  acessoSemanal?: number | null;
  progresso?: number | null;
  esperado?: number | null;
  aulasAplicadas?: number | null;
  semanasSemAcesso?: number | null;
  /** Segunda-feira da semana; padrão = semana de hoje. */
  semana?: string;
}

/**
 * Registro semanal de uso. Grava (ou atualiza) a linha da semana; os campos não enviados
 * repetem o registro mais recente, para o Health Score continuar com o quadro completo.
 */
export function registrarUso(d: Deps, ator: Ator, id: string, u: UsoIn): Promise<EscolaDoc> {
  return alterar(d, ator, id, "uso_semanal", async (tx, antes) => {
    const semana = segunda(u.semana ?? hoje(d));
    const base = antes.uso ?? {};
    const v = <K extends keyof Omit<UsoIn, "semana">>(k: K) => (u[k] !== undefined ? u[k] : (base[k] ?? null));
    const data = {
      acessoSemanal: v("acessoSemanal"),
      progresso: v("progresso"),
      esperado: v("esperado"),
      aulasAplicadas: v("aulasAplicadas"),
      semanasSemAcesso: v("semanasSemAcesso"),
    };
    await tx.usoSemanal.upsert({
      where: { escolaId_semana: { escolaId: id, semana: dataBanco(semana)! } },
      create: { escolaId: id, semana: dataBanco(semana)!, fonte: "manual", ...data },
      update: data,
    });
  });
}

export interface PesquisaIn {
  nota?: number | null;
  data?: string | null;
  papel?: string | null;
}

export function novaPesquisa(d: Deps, ator: Ator, id: string, tipo: "CSAT" | "NPS", p: PesquisaIn): Promise<EscolaDoc> {
  validarNota(tipo, p.nota);
  return alterar(d, ator, id, "pesquisa", async (tx) => {
    await tx.pesquisa.create({
      data: { escolaId: id, tipo, nota: p.nota ?? null, data: dataBanco(p.data ?? hoje(d))!, papelRespondente: p.papel ?? null },
    });
  });
}

/** Edita a pesquisa mais recente do tipo (cria se não houver), como a tela da escola faz. */
export function editarPesquisaAtual(d: Deps, ator: Ator, id: string, tipo: "CSAT" | "NPS", p: PesquisaIn): Promise<EscolaDoc> {
  validarNota(tipo, p.nota);
  return alterar(d, ator, id, "pesquisa", async (tx) => {
    const atual = await tx.pesquisa.findFirst({ where: { escolaId: id, tipo }, orderBy: [{ data: "desc" }, { id: "desc" }] });
    const data: Prisma.PesquisaUncheckedUpdateInput = {};
    if (p.nota !== undefined) data.nota = p.nota;
    if (p.data !== undefined) data.data = dataBanco(p.data ?? hoje(d))!;
    if (p.papel !== undefined) data.papelRespondente = p.papel;
    if (atual) await tx.pesquisa.update({ where: { id: atual.id }, data });
    else
      await tx.pesquisa.create({
        data: { escolaId: id, tipo, nota: p.nota ?? null, data: dataBanco(p.data ?? hoje(d))!, papelRespondente: p.papel ?? null },
      });
  });
}

function validarNota(tipo: "CSAT" | "NPS", nota: number | null | undefined) {
  if (nota == null) return;
  const [min, max] = tipo === "CSAT" ? [1, 5] : [0, 10];
  if (!Number.isInteger(nota) || nota < min || nota > max) throw new ErroApi(400, `A nota do ${tipo} vai de ${min} a ${max}.`);
}

// ---------------------------------------------------------------- renovação e saída

export interface PatchRenovacao {
  vencimento?: string | null;
  status?: string | null;
  novoAcv?: number | null;
  acvAdicional?: number | null;
}

export function salvarRenovacao(d: Deps, ator: Ator, id: string, p: PatchRenovacao): Promise<EscolaDoc> {
  return alterar(d, ator, id, "renovacao", async (tx, antes) => {
    const data: Prisma.RenovacaoUncheckedUpdateInput = {};
    if (p.vencimento !== undefined) data.vencimento = dataBanco(p.vencimento);
    if (p.novoAcv !== undefined) data.novoAcv = p.novoAcv;
    if (p.acvAdicional !== undefined) data.acvAdicional = p.acvAdicional;
    if (p.status !== undefined) {
      const st = STATUS_RENOVACAO.paraEnum(p.status ?? "Em aberto");
      if (!st) throw new ErroApi(400, "Situação da renovação inválida.");
      data.status = st;
      const a = mudarStatusRenovacao(antes, STATUS_RENOVACAO.paraTexto(st) as never, hoje(d));
      if (a.saida)
        await tx.saida.upsert({
          where: { escolaId: id },
          create: { escolaId: id, em: dataBanco(a.saida.em) },
          update: { em: dataBanco(a.saida.em) },
        });
    }
    const atual = await tx.renovacao.findFirst({ where: { escolaId: id }, orderBy: { criadaEm: "desc" } });
    if (atual) await tx.renovacao.update({ where: { id: atual.id }, data });
    else await tx.renovacao.create({ data: { ...(data as Prisma.RenovacaoUncheckedCreateInput), escolaId: id } });
  });
}

export interface PatchSaida {
  motivo?: string | null;
  em?: string | null;
  conversaEm?: string | null;
  obs?: string | null;
}

export function salvarSaida(d: Deps, ator: Ator, id: string, p: PatchSaida): Promise<EscolaDoc> {
  return alterar(d, ator, id, "saida", async (tx) => {
    const data: Prisma.SaidaUncheckedUpdateInput = {};
    if (p.motivo !== undefined) {
      const m = MOTIVO_SAIDA.paraEnum(p.motivo);
      if (p.motivo && !m) throw new ErroApi(400, "Motivo de saída inválido.");
      data.motivo = m;
    }
    if (p.em !== undefined) data.em = dataBanco(p.em);
    if (p.conversaEm !== undefined) data.conversaEm = dataBanco(p.conversaEm);
    if (p.obs !== undefined) data.obs = p.obs;
    await tx.saida.upsert({ where: { escolaId: id }, create: { ...(data as Prisma.SaidaUncheckedCreateInput), escolaId: id }, update: data });
  });
}
