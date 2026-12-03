/**
 * Rotas da API (seção 8). Todas sob /api, exigem sessão; usuários "leitura" só fazem GET.
 * Respostas em JSON, datas em AAAA-MM-DD.
 */
import { sincronizarHubspot, statusHubspot } from "../servicos/hubspot.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { ETAPAS, FASES, health, type Etapa } from "../domain/index.js";
import { carregarEscola, carregarEscolas, comHealth } from "../db/escolas.js";
import { CHAVE_PESSOA, PAPEL_PESSOA, STATUS_HEALTH, dataTexto, type ChavePessoa } from "../db/mapeamento.js";
import { ctxAtual, ErroApi, type Ator, type Deps, type Evento } from "../servicos/base.js";
import * as esc from "../servicos/escolas.js";
import { lerConfig, listarRotinas, salvarConfig } from "../servicos/config.js";
import { indicadores } from "../servicos/indicadores.js";
import { criarInteracao, excluirInteracao, listarInteracoes } from "../servicos/interacoes.js";
import { rodarMotor } from "../servicos/motor.js";
import { agirTarefa, criarTarefa, listarTarefas } from "../servicos/tarefas.js";
import { idPorNome, listarUsuarios, salvarUsuario } from "../servicos/usuarios.js";
import { caminhoLogin } from "./auth.js";

// ---------------------------------------------------------------- esquemas

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "data no formato AAAA-MM-DD");
const dataN = data.nullable();
const textoN = z.string().trim().max(10_000).nullable().transform((v) => (v === "" ? null : v));
const numN = z.number().finite().nullable();
const intN = z.number().int().nullable();

const PatchEscola = z
  .object({
    nome: z.string().trim().min(1).max(300),
    dataAssinatura: dataN,
    cs: z.string().nullable(),
    csId: z.string().uuid().nullable(),
    vendedor: textoN,
    acv: numN,
    plano: textoN,
    series: textoN,
    alunosContratados: intN,
    fase: z.enum(FASES),
    objetivos: textoN,
    passagemTexto: textoN,
    expansao: textoN,
    pontoFocalStatus: z.string().nullable(),
    trocaEm: dataN,
    chamadoRecorrente: z.boolean(),
    adocaoOk: z.boolean(),
  })
  .partial()
  .strict();

const NovaEscola = z
  .object({
    nome: z.string().trim().min(1).max(300),
    motivo: z.enum(["piloto", "cortesia", "teste"], { message: "Informe o motivo: piloto, cortesia ou teste." }),
    dataAssinatura: dataN.optional(),
    cs: z.string().nullable().optional(),
    plano: textoN.optional(),
    fase: z.enum(FASES).optional(),
    acv: numN.optional(),
  })
  .strict();

const MARCOS = [...ETAPAS.map((e) => e.k), "kickoffAgendado"] as unknown as [Etapa | "kickoffAgendado", ...(Etapa | "kickoffAgendado")[]];

const Pessoa = z.object({ nome: textoN, contato: textoN }).partial().strict();
const Calendario = z
  .object({
    inicioAulas: dataN,
    primeiraAulaAgendada: dataN,
    decisaoParceiros: dataN,
    fimAulas: dataN,
    organizacao: z.enum(["Bimestral", "Trimestral"]).nullable(),
    plantao: z.enum(["Bimestral", "Trimestral", "Conforme a necessidade"]).nullable(),
  })
  .partial()
  .strict();
const PausaIn = z.object({ de: dataN, ate: dataN, desc: textoN.optional() }).strict();
const Uso = z
  .object({
    acessoSemanal: numN,
    progresso: numN,
    esperado: numN,
    aulasAplicadas: intN,
    semanasSemAcesso: intN,
    semana: data,
  })
  .partial()
  .strict();
const PesquisaIn = z.object({ nota: intN, data: dataN, papel: textoN }).partial().strict();
const Renovacao = z.object({ vencimento: dataN, status: z.string().nullable(), novoAcv: numN, acvAdicional: z.number().nullable() }).partial().strict();
const Saida = z.object({ motivo: z.string().nullable(), em: dataN, conversaEm: dataN, obs: textoN }).partial().strict();

const NovaTarefa = z
  .object({
    escolaId: z.string().uuid(),
    titulo: z.string().trim().min(1).max(500),
    porque: textoN.optional(),
    resp: z.string(),
    prazo: dataN.optional(),
  })
  .strict();

const ConfigPatch = z
  .object({
    pesos: z.object({ uso: z.number(), progresso: z.number(), relac: z.number(), nps: z.number(), csat: z.number() }).partial().strict(),
    faixas: z.object({ saudavel: z.number(), atencao: z.number() }).partial().strict(),
    prazoCadastro: z.number().int().positive(),
    adocaoSemanas: z.number().int().positive(),
    rotinas: z.record(z.string(), z.object({ ativa: z.boolean() })),
  })
  .partial()
  .strict();

// ---------------------------------------------------------------- ajudantes

const ator = (req: FastifyRequest): Ator => req.ator!;

function exigirAdmin(req: FastifyRequest) {
  if (req.ator?.papel !== "admin") throw new ErroApi(403, "Só admins podem fazer isso.");
}

function chavePessoa(p: string): ChavePessoa {
  if (p in PAPEL_PESSOA) return p as ChavePessoa;
  if (p in CHAVE_PESSOA) return CHAVE_PESSOA[p as keyof typeof CHAVE_PESSOA];
  throw new ErroApi(404, "Papel inválido: use decisor, pontoFocal ou usuarios.");
}

type P = { id: string };

// ---------------------------------------------------------------- rotas

export async function rotasApi(app: FastifyInstance, d: Deps) {
  app.get("/api/me", async (req) => ({ ...req.ator, login: caminhoLogin(d) }));

  // configuração
  app.get("/api/config", async () => lerConfig(d));
  app.patch("/api/config", async (req) => {
    exigirAdmin(req);
    return salvarConfig(d, ator(req), ConfigPatch.parse(req.body));
  });

  // usuários (o time de CS)
  app.get("/api/usuarios", async () => listarUsuarios(d));
  app.patch<{ Params: P }>("/api/usuarios/:id", async (req) => {
    exigirAdmin(req);
    const b = z
      .object({ nome: z.string().trim().min(1), papel: z.enum(["admin", "cs", "leitura"]), ativo: z.boolean(), hubspotOwnerId: z.string().nullable() })
      .partial()
      .strict()
      .parse(req.body);
    return salvarUsuario(d, ator(req), req.params.id, b);
  });

  // escolas
  app.get<{ Querystring: { fase?: string; cs?: string; status?: string; q?: string } }>("/api/escolas", async (req) => {
    const ctx = await ctxAtual(d);
    const { fase, cs, status, q } = req.query;
    return (await carregarEscolas(d.db))
      .map((e) => comHealth(e, ctx))
      .filter(
        (e) =>
          (!fase || e.fase === fase) &&
          (!cs || e.csId === cs || e.cs === cs) &&
          (!status || (e.health!.status ?? "sem") === status) &&
          (!q || e.nome.toLowerCase().includes(q.toLowerCase())),
      );
  });

  app.get<{ Params: P }>("/api/escolas/:id", async (req) => {
    const e = await carregarEscola(d.db, req.params.id);
    if (!e) throw new ErroApi(404, "Escola não encontrada.");
    const ctx = await ctxAtual(d);
    const [interacoes, hub] = await Promise.all([
      listarInteracoes(d, e.doc.id),
      d.db.escolaHubspot.findMany({ where: { escolaId: e.doc.id } }),
    ]);
    return { ...e.doc, health: health(e.agg, ctx), interacoes, vinculosHubspot: hub };
  });

  app.get<{ Params: P; Querystring: { dias?: string } }>("/api/escolas/:id/health-historico", async (req) => {
    const dias = Math.min(730, Math.max(1, Number(req.query.dias) || 180));
    const desde = new Date(d.agora().getTime() - dias * 864e5);
    const rows = await d.db.healthHistorico.findMany({ where: { escolaId: req.params.id, data: { gte: desde } }, orderBy: { data: "asc" } });
    return rows.map((r) => ({ data: dataTexto(r.data), score: r.score, status: STATUS_HEALTH.paraTexto(r.status), cobertura: Number(r.cobertura), criticos: r.criticos }));
  });

  app.post("/api/escolas", async (req, reply) => {
    const b = NovaEscola.parse(req.body);
    const doc = await esc.criarEscola(d, ator(req), { ...b, csId: await idPorNome(d, b.cs) });
    return reply.code(201).send(doc);
  });

  app.patch<{ Params: P }>("/api/escolas/:id", async (req) => {
    const { cs, ...b } = PatchEscola.parse(req.body);
    const p: esc.PatchEscola = { ...b };
    if (cs !== undefined) p.csId = await idPorNome(d, cs);
    return esc.patchEscola(d, ator(req), req.params.id, p);
  });

  app.delete<{ Params: P }>("/api/escolas/:id", async (req, reply) => {
    exigirAdmin(req);
    await esc.excluirEscola(d, ator(req), req.params.id);
    return reply.code(204).send();
  });

  app.put<{ Params: P & { etapa: string } }>("/api/escolas/:id/etapas/:etapa", async (req) => {
    const etapa = z.enum(MARCOS).parse(req.params.etapa);
    const { feita_em } = z.object({ feita_em: dataN }).strict().parse(req.body);
    return esc.marcarEtapa(d, ator(req), req.params.id, etapa, feita_em);
  });

  app.put<{ Params: P & { papel: string } }>("/api/escolas/:id/pessoas/:papel", async (req) =>
    esc.salvarPessoa(d, ator(req), req.params.id, chavePessoa(req.params.papel), Pessoa.parse(req.body)),
  );

  app.put<{ Params: P }>("/api/escolas/:id/calendario", async (req) =>
    esc.salvarCalendario(d, ator(req), req.params.id, Calendario.parse(req.body)),
  );

  app.post<{ Params: P }>("/api/escolas/:id/pausas", async (req) => esc.adicionarPausa(d, ator(req), req.params.id, PausaIn.parse(req.body)));
  app.put<{ Params: P }>("/api/escolas/:id/pausas", async (req) =>
    esc.substituirPausas(d, ator(req), req.params.id, z.object({ pausas: z.array(PausaIn) }).strict().parse(req.body).pausas),
  );
  app.delete<{ Params: P & { pid: string } }>("/api/escolas/:id/pausas/:pid", async (req) =>
    esc.removerPausa(d, ator(req), req.params.id, req.params.pid),
  );

  app.post<{ Params: P }>("/api/escolas/:id/uso", async (req) => esc.registrarUso(d, ator(req), req.params.id, Uso.parse(req.body)));

  app.post<{ Params: P }>("/api/escolas/:id/pesquisas", async (req) => {
    const { tipo, ...p } = PesquisaIn.extend({ tipo: z.enum(["CSAT", "NPS"]) }).parse(req.body);
    return esc.novaPesquisa(d, ator(req), req.params.id, tipo, p);
  });
  app.patch<{ Params: P & { tipo: string } }>("/api/escolas/:id/pesquisas/:tipo", async (req) => {
    const tipo = z.enum(["CSAT", "NPS"]).parse(req.params.tipo.toUpperCase());
    return esc.editarPesquisaAtual(d, ator(req), req.params.id, tipo, PesquisaIn.parse(req.body));
  });

  app.put<{ Params: P }>("/api/escolas/:id/renovacao", async (req) => esc.salvarRenovacao(d, ator(req), req.params.id, Renovacao.parse(req.body)));
  app.put<{ Params: P }>("/api/escolas/:id/saida", async (req) => esc.salvarSaida(d, ator(req), req.params.id, Saida.parse(req.body)));

  // interações
  app.get<{ Querystring: { escola?: string } }>("/api/interacoes", async (req) => listarInteracoes(d, req.query.escola));
  app.get<{ Params: P }>("/api/escolas/:id/interacoes", async (req) => listarInteracoes(d, req.params.id));
  app.post<{ Params: P }>("/api/escolas/:id/interacoes", async (req, reply) => {
    const b = z.object({ data: dataN.optional(), tipo: z.string(), com: textoN.optional(), resumo: z.string().trim().min(1) }).strict().parse(req.body);
    return reply.code(201).send(await criarInteracao(d, ator(req), req.params.id, b));
  });
  app.delete<{ Params: P }>("/api/interacoes/:id", async (req, reply) => {
    await excluirInteracao(d, ator(req), req.params.id);
    return reply.code(204).send();
  });

  // tarefas
  app.get<{ Querystring: Record<string, string | undefined> }>("/api/tarefas", async (req) => {
    const f = z
      .object({
        status: z.enum(["aberta", "feita", "dispensada", "resolvida"]),
        resp: z.string(),
        cs: z.string(),
        escola: z.string(),
        vence: z.enum(["hoje", "atrasadas", "semana"]),
      })
      .partial()
      .parse(req.query);
    return listarTarefas(d, f);
  });
  app.post("/api/tarefas", async (req, reply) => reply.code(201).send(await criarTarefa(d, ator(req), NovaTarefa.parse(req.body))));
  app.patch<{ Params: P }>("/api/tarefas/:id", async (req) => {
    const { acao } = z.object({ acao: z.enum(["feita", "dispensar", "adiar", "reabrir"]) }).strict().parse(req.body);
    return agirTarefa(d, ator(req), req.params.id, acao);
  });

  // rotinas e motor
  app.get("/api/rotinas", async () => listarRotinas(d));
  app.patch<{ Params: P }>("/api/rotinas/:id", async (req) => {
    exigirAdmin(req);
    const { ativa } = z.object({ ativa: z.boolean() }).strict().parse(req.body);
    if (!(await listarRotinas(d)).some((r) => r.id === req.params.id)) throw new ErroApi(404, "Rotina não encontrada.");
    await salvarConfig(d, ator(req), { rotinas: { [req.params.id]: { ativa } } });
    return (await listarRotinas(d)).find((r) => r.id === req.params.id);
  });
  app.post("/api/motor/rodar", async (req) => rodarMotor(d, { ator: ator(req), manual: true }));
  app.get("/api/motor/execucoes", async () => {
    const rows = await d.db.execucaoMotor.findMany({ orderBy: { em: "desc" }, take: 90 });
    const nomes = new Map((await d.db.usuario.findMany({ select: { id: true, nome: true } })).map((u) => [u.id, u.nome]));
    return rows.map((r) => ({ ...r, em: r.em.toISOString(), porNome: nomes.get(r.por) ?? r.por }));
  });

  // HubSpot (só leitura): sincronização manual completa e situação das últimas leituras
  app.post("/api/hubspot/sync", async (req) => sincronizarHubspot(d, { tipo: "completa", por: ator(req).id ?? ator(req).nome }));
  app.get("/api/hubspot/status", async () => statusHubspot(d));

  // visão geral
  app.get("/api/indicadores", async () => indicadores(d));

  // tempo real (SSE)
  app.get("/api/eventos", async (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(": conectado\n\n");
    const enviar = (e: Evento) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const pulso = setInterval(() => res.write(": pulso\n\n"), 25_000);
    d.eventos.on("evento", enviar);
    req.raw.on("close", () => {
      clearInterval(pulso);
      d.eventos.off("evento", enviar);
    });
  });
}
