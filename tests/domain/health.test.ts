import { describe, expect, it } from "vitest";
import { health, type EscolaAgg } from "../../src/domain/index.js";
import { ctx, escolaSaudavel } from "./helpers.js";

const comp = (e: EscolaAgg, k: string) => health(e, ctx()).componentes.find((c) => c.k === k)!;

describe("Health Score (item 1)", () => {
  it("com todos os dados", () => {
    const e = escolaSaudavel({
      uso: { acessoSemanal: 80, progresso: 45, esperado: 50 },
      nps: { nota: 9, data: "2026-11-20", papel: "Ponto focal" },
      csat: { nota: 5 },
      interacoes: [{ data: "2026-11-23" }], // 10 dias
    });
    const h = health(e, ctx());
    // 0,8×40 + 0,9×30 + 1×15 + 0,9×10 + 1×5 = 88
    expect(h.score).toBe(88);
    expect(h.cobertura).toBe(1);
    expect(h.status).toBe("Saudável");
    expect(h.criticos).toEqual([]);
    expect(h.componentes.map((c) => c.valor)).toEqual([0.8, 0.9, 1, 0.9, 1]);
  });

  it("sem NPS e sem CSAT redistribui os pesos", () => {
    const e = escolaSaudavel({ uso: { acessoSemanal: 80, progresso: 45, esperado: 50 }, nps: null, csat: null });
    const h = health(e, ctx());
    // (32 + 27 + 15) / 85 = 87,06
    expect(h.score).toBe(87);
    expect(h.cobertura).toBeCloseTo(0.85);
    expect(comp(e, "nps").valor).toBeNull();
    expect(comp(e, "csat").valor).toBeNull();
  });

  it("sem nenhum dado devolve score null e nenhum status", () => {
    const h = health({ id: "x" }, ctx());
    expect(h.score).toBeNull();
    expect(h.status).toBeNull();
    expect(h.cobertura).toBe(0);
    expect(h.componentes.every((c) => c.valor === null)).toBe(true);
  });

  it("relacionamento sem ponto focal e sem interação conta como sem dado", () => {
    const e = escolaSaudavel({ uso: { acessoSemanal: 80 }, nps: null, csat: null, pessoas: {}, interacoes: [] });
    expect(comp(e, "relac").valor).toBeNull();
    expect(comp(e, "relac").resumo).toBe("sem dado");
    const h = health(e, ctx());
    expect(h.score).toBe(80); // só o uso
    expect(h.cobertura).toBeCloseTo(0.4);
  });

  it("progresso com esperado 0 conta como sem dado", () => {
    const e = escolaSaudavel({ uso: { acessoSemanal: 80, progresso: 30, esperado: 0 }, nps: null, csat: null });
    expect(comp(e, "progresso").valor).toBeNull();
    // (32 + 15) / 55 = 85,45
    expect(health(e, ctx()).score).toBe(85);
  });

  it("relacionamento: B = 1 até 30 dias, 0,5 de 31 a 60, 0 depois", () => {
    const rel = (data: string) => comp(escolaSaudavel({ interacoes: [{ data }] }), "relac").valor;
    expect(rel("2026-11-03")).toBe(1); // 30 dias
    expect(rel("2026-11-02")).toBe(0.75); // 31 dias
    expect(rel("2026-10-04")).toBe(0.75); // 60 dias
    expect(rel("2026-10-03")).toBe(0.5); // 61 dias
    expect(comp(escolaSaudavel({ interacoes: [] }), "relac").valor).toBe(0.5);
    expect(comp(escolaSaudavel({ pessoas: {} }), "relac").valor).toBe(0.5);
    // ponto focal registrado mas que saiu, sem interação: tem dado e vale 0
    expect(comp(escolaSaudavel({ pontoFocalStatus: "Saiu, sem substituto", interacoes: [] }), "relac").valor).toBe(0);
  });

  it("faixas: Atenção de 40 a 69, Em risco abaixo de 40", () => {
    // só o uso tem dado: score = acesso
    const st = (acesso: number) =>
      health(escolaSaudavel({ uso: { acessoSemanal: acesso }, nps: null, csat: null, pessoas: {}, interacoes: [] }), ctx());
    expect(st(70).status).toBe("Saudável");
    expect(st(69).status).toBe("Atenção");
    expect(st(40).status).toBe("Atenção");
    expect(st(39).status).toBe("Em risco");
  });
});
