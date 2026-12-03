import {
  avaliar,
  criarCtx,
  reconciliar,
  type Ctx,
  type EscolaAgg,
  type OpcoesCtx,
  type TarefaExistente,
} from "../../src/domain/index.js";

/** Quinta-feira, 03/12/2026. */
export const HOJE = "2026-12-03";

export const ctx = (op: OpcoesCtx = {}): Ctx => criarCtx({ hoje: HOJE, ...op });

/** Escola com Health Score 100 e nenhum evento crítico (fase Acompanhamento). */
export function escolaSaudavel(over: Partial<EscolaAgg> = {}): EscolaAgg {
  return {
    id: "e1",
    nome: "Escola Teste",
    dataAssinatura: "2026-01-10",
    fase: "Acompanhamento",
    faseDesde: "2026-11-01",
    impl: {},
    pessoas: { pontoFocal: { nome: "Maria" } },
    pontoFocalStatus: "Ativo",
    uso: { acessoSemanal: 100, progresso: 50, esperado: 50, aulasAplicadas: 10, semanasSemAcesso: 0 },
    nps: { nota: 10, data: "2026-11-20", papel: "Decisor" },
    csat: { nota: 5, data: "2026-10-01" },
    interacoes: [{ data: "2026-11-25", tipo: "Contato" }],
    ...over,
  };
}

/** Banco de tarefas em memória, para exercitar o motor de ponta a ponta. */
export class TarefasEmMemoria {
  porChave = new Map<string, TarefaExistente & { porque?: string; titulo?: string; resolvidaEm?: string }>();

  lista() {
    return [...this.porChave.values()];
  }

  /** Roda o motor completo: avalia, reconcilia e aplica. Devolve as contagens. */
  rodar(escolas: EscolaAgg[], c: Ctx, escopo?: string[]) {
    const { quero } = avaliar(escolas, c);
    const r = reconciliar(quero, this.lista(), c.hoje, {
      escolasExistentes: new Set(escolas.map((e) => e.id)),
      escopo: escopo ? new Set(escopo) : undefined,
    });
    for (const t of r.criar) this.porChave.set(t.chave, { ...t });
    for (const t of r.reabrir) Object.assign(this.porChave.get(t.chave)!, { status: "aberta", porque: t.porque, prazo: t.prazo });
    for (const t of r.resolver) Object.assign(this.porChave.get(t.chave)!, { status: "resolvida", resolvidaEm: t.resolvidaEm });
    return { novas: r.criar.length, reabertas: r.reabrir.length, resolvidas: r.resolver.length };
  }

  daRegra(regra: string) {
    return this.lista().filter((t) => t.chave?.startsWith(`a_${regra}_`));
  }
}
