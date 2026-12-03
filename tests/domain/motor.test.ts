import { describe, expect, it } from "vitest";
import { avaliar, chaveTarefa, reconciliar, ROTINAS, type EscolaAgg, type Rotina } from "../../src/domain/index.js";
import { ctx, escolaSaudavel, TarefasEmMemoria } from "./helpers.js";

const implantacao = (over: Partial<EscolaAgg> = {}): EscolaAgg => ({
  id: "imp1",
  nome: "Escola Nova",
  dataAssinatura: "2026-12-01",
  fase: "Implantação",
  faseDesde: "2026-12-01",
  impl: {},
  ...over,
});

const rotinaFalsa: Rotina = { id: "falsa", grupo: "Implantação", pri: 1, nome: "", gatilho: "", acao: "", prazo: "", run: () => [] };

describe("chave das tarefas automáticas", () => {
  it("troca o que está fora de [A-Za-z0-9_-] por -", () => {
    expect(chaveTarefa("regua", "e1", "60:2027-01-31")).toBe("a_regua_e1_60-2027-01-31");
    expect(chaveTarefa("passagem", "e1", "")).toBe("a_passagem_e1_");
    expect(chaveTarefa("x", "ã b", "c")).toBe("a_x_--b_c");
  });
});

describe("Motor (item 5)", () => {
  it("é idempotente: duas execuções seguidas não criam tarefas novas", () => {
    const db = new TarefasEmMemoria();
    const escolas = [implantacao(), escolaSaudavel({ id: "e2", nps: { nota: 3, data: "2026-12-01" } })];
    const r1 = db.rodar(escolas, ctx());
    expect(r1.novas).toBeGreaterThan(0);
    const r2 = db.rodar(escolas, ctx());
    expect(r2).toEqual({ novas: 0, reabertas: 0, resolvidas: 0 });
  });

  it("cria a tarefa com os dados da rotina e prazo = hoje quando a rotina não dá prazo", () => {
    const { quero } = avaliar([implantacao()], ctx());
    const r = reconciliar(quero, [], "2026-12-03", { escolasExistentes: new Set(["imp1"]) });
    const t = r.criar.find((x) => x.regra === "passagem")!;
    expect(t).toMatchObject({
      chave: "a_passagem_imp1_",
      origem: "auto",
      status: "aberta",
      titulo: "Registrar a ficha de passagem e avisar o CS",
      porque: "Contrato assinado em 01/12/2026.",
      responsavel: "Comercial",
      prazo: "2026-12-02",
      criadaEm: "2026-12-03",
    });

    const semPrazo: Rotina = { ...rotinaFalsa, run: () => [{ c: "", t: "x", w: "y", p: null, r: "CS" }] };
    const q2 = avaliar([implantacao()], ctx(), [semPrazo]).quero;
    expect(reconciliar(q2, [], "2026-12-03", { escolasExistentes: new Set() }).criar[0]!.prazo).toBe("2026-12-03");
  });

  it("resolve a tarefa quando a condição some", () => {
    const db = new TarefasEmMemoria();
    const e = implantacao();
    db.rodar([e], ctx());
    expect(db.daRegra("passagem")[0]!.status).toBe("aberta");

    const r = db.rodar([{ ...e, impl: { passagem: "2026-12-02" } }], ctx());
    expect(r.resolvidas).toBe(1);
    expect(db.daRegra("passagem")[0]).toMatchObject({ status: "resolvida", resolvidaEm: "2026-12-03" });
    // a próxima etapa aparece
    expect(db.daRegra("ambiente")[0]!.status).toBe("aberta");
  });

  it("reabre a tarefa resolvida quando a condição volta, mantendo o prazo se for fixo", () => {
    const db = new TarefasEmMemoria();
    const e = escolaSaudavel({ fase: "Adoção", faseDesde: "2026-11-20", uso: { aulasAplicadas: 2, acessoSemanal: 100 } });
    db.rodar([e], ctx());
    const t = db.daRegra("adocao")[0]!;
    expect(t.prazo).toBe("2026-12-07"); // hoje (qui) + 2 du

    db.rodar([{ ...e, uso: { aulasAplicadas: 0, acessoSemanal: 100 } }], ctx());
    expect(t.status).toBe("resolvida");

    const depois = ctx({ hoje: "2026-12-10" });
    const r = db.rodar([e], depois);
    expect(r.reabertas).toBe(1);
    expect(t.status).toBe("aberta");
    expect(t.prazo).toBe("2026-12-07"); // fixo: não muda
  });

  it("reabre a tarefa não fixa com o prazo novo da rotina", () => {
    const db = new TarefasEmMemoria();
    const e = implantacao();
    db.rodar([e], ctx());
    db.rodar([{ ...e, impl: { passagem: "2026-12-02" } }], ctx());
    const t = db.daRegra("passagem")[0]!;
    expect(t.status).toBe("resolvida");

    // passagem desmarcada e assinatura corrigida
    db.rodar([{ ...e, dataAssinatura: "2026-12-03", impl: {} }], ctx());
    expect(t.status).toBe("aberta");
    expect(t.prazo).toBe("2026-12-04");
    expect(t.porque).toBe("Contrato assinado em 03/12/2026.");
  });

  it("não mexe em tarefas feitas ou dispensadas", () => {
    const db = new TarefasEmMemoria();
    const e = implantacao({ impl: { passagem: "2026-12-02" } });
    db.rodar([e], ctx());
    const amb = db.daRegra("ambiente")[0]!;
    amb.status = "feita";
    const cad = { chave: chaveTarefa("cadastro", e.id, ""), origem: "auto" as const, status: "dispensada" as const, prazo: "2026-12-31", escolaId: e.id };
    db.porChave.set(cad.chave, cad);

    // condição continua valendo: nada reabre nem duplica
    const r1 = db.rodar([e], ctx());
    expect(r1).toEqual({ novas: 0, reabertas: 0, resolvidas: 0 });
    // condição some: feitas e dispensadas não viram "resolvida"
    db.rodar([{ ...e, impl: { passagem: "2026-12-02", ambSol: "2026-12-03", cadastro: "2026-12-03" } }], ctx());
    expect(amb.status).toBe("feita");
    expect(cad.status).toBe("dispensada");
  });

  it("não resolve tarefas manuais, de escola excluída nem fora do escopo", () => {
    const db = new TarefasEmMemoria();
    const a = implantacao({ id: "a" });
    const b = implantacao({ id: "b" });
    db.rodar([a, b], ctx());
    db.porChave.set("manual", { chave: null, origem: "manual", status: "aberta", prazo: "2026-12-03", escolaId: "a" } as never);

    // só a escola "a" foi reavaliada (gatilho por escrita) e a condição dela sumiu
    const aOk = { ...a, impl: { passagem: "2026-12-02" } };
    const { quero } = avaliar([aOk], ctx());
    const r = reconciliar(quero, db.lista(), "2026-12-03", { escolasExistentes: new Set(["a", "b"]), escopo: new Set(["a"]) });
    expect(r.resolver.map((x) => x.chave)).toEqual(["a_passagem_a_"]);

    // escola "b" excluída: a tarefa dela fica como está
    const r2 = reconciliar(quero, db.lista(), "2026-12-03", { escolasExistentes: new Set(["a"]) });
    expect(r2.resolver.map((x) => x.chave)).toEqual(["a_passagem_a_"]);
  });

  it("rotina desativada na configuração não gera tarefas", () => {
    const c = ctx({ config: { rotinas: { passagem: { ativa: false } } } });
    const regras = [...avaliar([implantacao()], c).quero.values()].map((t) => t.regra);
    expect(regras).not.toContain("passagem");
  });

  it("erro numa rotina não derruba as outras", () => {
    const quebrada: Rotina = {
      ...rotinaFalsa,
      id: "quebrada",
      run: () => {
        throw new Error("falhou");
      },
    };
    const { quero, erros } = avaliar([implantacao()], ctx(), [quebrada, ...ROTINAS]);
    expect(erros).toEqual([{ regra: "quebrada", escolaId: "imp1", mensagem: "falhou" }]);
    expect(quero.size).toBeGreaterThan(0);
  });
});
