import { addD, aplicarAcao, type AcaoTarefa } from "../domain/index.js";
import type { Prisma, Tarefa } from "../db/generated/client.js";
import { dataBanco, dataTexto, RESPONSAVEL } from "../db/mapeamento.js";
import { auditar, ctxAtual, ErroApi, hoje, type Ator, type Deps } from "./base.js";

/** Tarefa no formato do painel. */
export interface TarefaDoc {
  id: string;
  chave: string | null;
  origem: "auto" | "manual";
  regra: string | null;
  escolaId: string | null;
  titulo: string;
  porque: string | null;
  resp: string;
  prazo: string;
  status: Tarefa["status"];
  adiada: number;
  feitaEm: string | null;
  feitaPor: string | null;
  resolvidaEm: string | null;
  criadaEm: string;
}

export const tarefaDoc = (t: Tarefa): TarefaDoc => ({
  id: t.id,
  chave: t.chave,
  origem: t.origem,
  regra: t.regra,
  escolaId: t.escolaId,
  titulo: t.titulo,
  porque: t.porque,
  resp: RESPONSAVEL.paraTexto(t.responsavel)!,
  prazo: dataTexto(t.prazo)!,
  status: t.status,
  adiada: t.adiada,
  feitaEm: dataTexto(t.feitaEm),
  feitaPor: t.feitaPor,
  resolvidaEm: dataTexto(t.resolvidaEm),
  criadaEm: t.criadaEm.toISOString(),
});

export interface FiltroTarefas {
  status?: Tarefa["status"];
  resp?: string;
  /** id do CS responsável pela escola */
  cs?: string;
  escola?: string;
  vence?: "hoje" | "atrasadas" | "semana";
}

export async function listarTarefas(d: Deps, f: FiltroTarefas = {}): Promise<TarefaDoc[]> {
  const h = hoje(d);
  const where: Prisma.TarefaWhereInput = { escola: { excluidaEm: null } };
  if (f.status) where.status = f.status;
  if (f.resp) {
    const r = RESPONSAVEL.paraEnum(f.resp);
    if (!r) return [];
    where.responsavel = r;
  }
  if (f.escola) where.escolaId = f.escola;
  if (f.cs) where.escola = { excluidaEm: null, csResponsavelId: f.cs };
  if (f.vence === "hoje") where.prazo = dataBanco(h)!;
  if (f.vence === "atrasadas") where.prazo = { lt: dataBanco(h)! };
  if (f.vence === "semana") where.prazo = { lte: dataBanco(addD(h, 7))! };
  const rows = await d.db.tarefa.findMany({ where, orderBy: [{ prazo: "asc" }, { criadaEm: "asc" }] });
  return rows.map(tarefaDoc);
}

export interface NovaTarefaManual {
  escolaId: string;
  titulo: string;
  porque?: string | null;
  resp: string;
  prazo?: string | null;
}

export async function criarTarefa(d: Deps, ator: Ator, t: NovaTarefaManual): Promise<TarefaDoc> {
  const responsavel = RESPONSAVEL.paraEnum(t.resp);
  if (!responsavel) throw new ErroApi(400, "Responsável inválido.");
  const doc = await d.db.$transaction(async (tx) => {
    const e = await tx.escola.findFirst({ where: { id: t.escolaId, excluidaEm: null }, select: { id: true } });
    if (!e) throw new ErroApi(404, "Escola não encontrada.");
    const row = await tx.tarefa.create({
      data: {
        origem: "manual",
        escolaId: t.escolaId,
        titulo: t.titulo,
        porque: t.porque ?? null,
        responsavel,
        prazo: dataBanco(t.prazo || hoje(d))!,
      },
    });
    const doc = tarefaDoc(row);
    await auditar(tx, ator, "tarefa", row.id, null, { ...doc });
    return doc;
  });
  d.eventos.emitir("tarefas", doc.id);
  return doc;
}

export async function agirTarefa(d: Deps, ator: Ator, id: string, acao: AcaoTarefa): Promise<TarefaDoc> {
  const ctx = await ctxAtual(d);
  const doc = await d.db.$transaction(async (tx) => {
    const t = await tx.tarefa.findUnique({ where: { id } });
    if (!t) throw new ErroApi(404, "Tarefa não encontrada.");
    const antes = tarefaDoc(t);
    const a = aplicarAcao({ status: t.status, prazo: antes.prazo, adiada: t.adiada }, acao, ctx, ator.nome);
    const row = await tx.tarefa.update({
      where: { id },
      data: {
        ...(a.status !== undefined ? { status: a.status } : {}),
        ...(a.prazo !== undefined ? { prazo: dataBanco(a.prazo)! } : {}),
        ...(a.adiada !== undefined ? { adiada: a.adiada } : {}),
        ...(a.feitaEm !== undefined ? { feitaEm: dataBanco(a.feitaEm) } : {}),
        ...(a.feitaPor !== undefined ? { feitaPor: a.feitaPor } : {}),
        ...(a.resolvidaEm !== undefined ? { resolvidaEm: dataBanco(a.resolvidaEm) } : {}),
      },
    });
    const depois = tarefaDoc(row);
    await auditar(tx, ator, "tarefa", id, { ...antes }, { ...depois });
    return depois;
  });
  d.eventos.emitir("tarefas", id);
  // reabrir uma tarefa automática cuja condição já sumiu: o motor a resolve de novo
  if (acao === "reabrir" && doc.escolaId) d.agendarMotor(doc.escolaId);
  return doc;
}
