/**
 * Motor no servidor: carrega as escolas, roda `avaliar` + `reconciliar` do domínio e grava
 * o resultado. Execuções são serializadas neste processo; a chave única da tarefa protege
 * contra duplicatas se dois processos rodarem ao mesmo tempo.
 */
import { avaliar, EXECUCOES_MANTIDAS, reconciliar } from "../domain/index.js";
import { carregarEscolas } from "../db/escolas.js";
import { dataBanco, dataTexto, RESPONSAVEL } from "../db/mapeamento.js";
import type { Prisma } from "../db/generated/client.js";
import { ctxAtual, type Ator, type Deps } from "./base.js";

export interface ResultadoMotor {
  novas: number;
  resolvidas: number;
  reabertas: number;
  erros: { regra: string; escolaId: string; mensagem: string }[];
  duracaoMs: number;
}

export interface OpcoesMotor {
  /** Escolas a avaliar; omitido = todas. */
  escopo?: string[];
  ator: Ator | "agendado" | "gatilho";
  manual?: boolean;
}

let fila: Promise<unknown> = Promise.resolve();

export function rodarMotor(d: Deps, op: OpcoesMotor): Promise<ResultadoMotor> {
  const run = fila.then(() => executar(d, op));
  fila = run.catch(() => undefined);
  return run;
}

async function executar(d: Deps, op: OpcoesMotor): Promise<ResultadoMotor> {
  const t0 = Date.now();
  const ctx = await ctxAtual(d);
  const escolas = await carregarEscolas(d.db, op.escopo);
  const { quero, erros } = avaliar(
    escolas.map((e) => e.agg),
    ctx,
  );
  const existentes = await d.db.tarefa.findMany({
    where: { origem: "auto", ...(op.escopo ? { escolaId: { in: op.escopo } } : {}) },
    select: { chave: true, origem: true, status: true, prazo: true, escolaId: true },
  });
  const rec = reconciliar(
    quero,
    existentes.map((t) => ({ ...t, prazo: dataTexto(t.prazo)! })),
    ctx.hoje,
    { escolasExistentes: new Set(escolas.map((e) => e.doc.id)), escopo: op.escopo ? new Set(op.escopo) : undefined },
  );

  await d.db.$transaction(async (tx) => {
    if (rec.criar.length)
      await tx.tarefa.createMany({
        skipDuplicates: true,
        data: rec.criar.map((t) => ({
          chave: t.chave,
          origem: "auto" as const,
          regra: t.regra,
          escolaId: t.escolaId,
          titulo: t.titulo,
          porque: t.porque,
          responsavel: RESPONSAVEL.paraEnum(t.responsavel) ?? "cs",
          prazo: dataBanco(t.prazo)!,
          status: "aberta" as const,
        })),
      });
    for (const t of rec.reabrir)
      await tx.tarefa.update({
        where: { chave: t.chave },
        data: { status: "aberta", porque: t.porque, prazo: dataBanco(t.prazo)!, resolvidaEm: null },
      });
    if (rec.resolver.length)
      await tx.tarefa.updateMany({
        where: { chave: { in: rec.resolver.map((t) => t.chave) }, status: "aberta" },
        data: { status: "resolvida", resolvidaEm: dataBanco(ctx.hoje) },
      });
  });

  const r: ResultadoMotor = {
    novas: rec.criar.length,
    resolvidas: rec.resolver.length,
    reabertas: rec.reabrir.length,
    erros,
    duracaoMs: Date.now() - t0,
  };
  const mudou = r.novas || r.resolvidas || r.reabertas;
  // Execuções do gatilho só ficam registradas quando mudam algo (como no front end antigo).
  if (mudou || op.manual || op.ator === "agendado" || erros.length) {
    await d.db.execucaoMotor.create({
      data: {
        por: typeof op.ator === "string" ? op.ator : (op.ator.id ?? op.ator.nome),
        escopo: op.escopo ?? [],
        novas: r.novas,
        resolvidas: r.resolvidas,
        reabertas: r.reabertas,
        manual: !!op.manual,
        duracaoMs: r.duracaoMs,
        erros: erros.length ? (erros as unknown as Prisma.InputJsonValue) : undefined,
      },
    });
    const velhas = await d.db.execucaoMotor.findMany({ orderBy: { em: "desc" }, skip: EXECUCOES_MANTIDAS, select: { id: true } });
    if (velhas.length) await d.db.execucaoMotor.deleteMany({ where: { id: { in: velhas.map((v) => v.id) } } });
    d.eventos.emitir("execucoes");
  }
  if (mudou) d.eventos.emitir("tarefas");
  return r;
}

/**
 * Agenda o motor depois de escritas: junta as escolas tocadas durante `atrasoMs` e roda uma
 * vez só para elas (ou para todas, se alguma escrita mudou a configuração).
 * Em produção o servidor usa a fila do pg-boss (src/jobs/fila.ts); este agendador em memória
 * fica para os testes da API.
 */
export function criarAgendador(getDeps: () => Deps, atrasoMs: number) {
  let timer: NodeJS.Timeout | null = null;
  let ids = new Set<string>();
  let todas = false;
  const pendentes: Promise<unknown>[] = [];

  function disparar() {
    timer = null;
    const escopo = todas ? undefined : [...ids];
    ids = new Set();
    todas = false;
    const p = rodarMotor(getDeps(), { escopo, ator: "gatilho" }).catch((e) => console.error("motor (gatilho)", e));
    pendentes.push(p);
    void p.finally(() => pendentes.splice(pendentes.indexOf(p), 1));
  }

  return {
    agendar(escolaId: string | null) {
      if (escolaId == null) todas = true;
      else ids.add(escolaId);
      if (timer) clearTimeout(timer);
      timer = setTimeout(disparar, atrasoMs);
    },
    /** Dispara o que estiver pendente e espera terminar (testes e desligamento). */
    async esvaziar() {
      if (timer) {
        clearTimeout(timer);
        disparar();
      }
      await Promise.all(pendentes);
    },
  };
}
