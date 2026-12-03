import type { Interacao } from "../db/generated/client.js";
import { dataBanco, dataTexto, TIPO_INTERACAO } from "../db/mapeamento.js";
import { auditar, ErroApi, hoje, type Ator, type Deps } from "./base.js";

export interface InteracaoDoc {
  id: string;
  escolaId: string;
  data: string;
  tipo: string;
  com: string | null;
  resumo: string | null;
  por: string | null;
  porId: string | null;
}

type Row = Interacao & { porUsuario: { nome: string } | null };

const doc = (i: Row): InteracaoDoc => ({
  id: i.id,
  escolaId: i.escolaId,
  data: dataTexto(i.data)!,
  tipo: TIPO_INTERACAO.paraTexto(i.tipo)!,
  com: i.com,
  resumo: i.resumo,
  por: i.porUsuario?.nome ?? null,
  porId: i.porUsuarioId,
});

const inc = { porUsuario: { select: { nome: true } } } as const;

export async function listarInteracoes(d: Deps, escolaId?: string): Promise<InteracaoDoc[]> {
  const rows = await d.db.interacao.findMany({
    where: { escola: { excluidaEm: null }, ...(escolaId ? { escolaId } : {}) },
    include: inc,
    orderBy: [{ data: "desc" }, { criadaEm: "desc" }],
  });
  return rows.map(doc);
}

export interface NovaInteracao {
  data?: string | null;
  tipo: string;
  com?: string | null;
  resumo: string;
}

export async function criarInteracao(d: Deps, ator: Ator, escolaId: string, n: NovaInteracao): Promise<InteracaoDoc> {
  const tipo = TIPO_INTERACAO.paraEnum(n.tipo);
  if (!tipo) throw new ErroApi(400, "Tipo de interação inválido.");
  const r = await d.db.$transaction(async (tx) => {
    const e = await tx.escola.findFirst({ where: { id: escolaId, excluidaEm: null }, select: { id: true } });
    if (!e) throw new ErroApi(404, "Escola não encontrada.");
    const row = await tx.interacao.create({
      data: { escolaId, data: dataBanco(n.data || hoje(d))!, tipo, com: n.com ?? null, resumo: n.resumo, porUsuarioId: ator.id },
      include: inc,
    });
    const x = doc(row);
    await auditar(tx, ator, "interacao", row.id, null, { ...x });
    return x;
  });
  d.eventos.emitir("interacoes", r.id);
  d.agendarMotor(escolaId);
  return r;
}

export async function excluirInteracao(d: Deps, ator: Ator, id: string): Promise<void> {
  const escolaId = await d.db.$transaction(async (tx) => {
    const row = await tx.interacao.findUnique({ where: { id }, include: inc });
    if (!row) throw new ErroApi(404, "Interação não encontrada.");
    await tx.interacao.delete({ where: { id } });
    await auditar(tx, ator, "interacao", id, { ...doc(row) }, null);
    return row.escolaId;
  });
  d.eventos.emitir("interacoes", id);
  d.agendarMotor(escolaId);
}
