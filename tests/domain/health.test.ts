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
    // O relacionamento "nunca fica sem dado" (seção 5.4); por isso o score só é null quando
    // nenhum componente com peso tem dado, ou seja, com peso 0 no relacionamento.
    const c = ctx({ config: { pesos: { relac: 0 } } });
    const h = health({ id: "x" }, c);
    expect(h.score).toBeNull();
    expect(h.status).toBeNull();
    expect(h.cobertura).toBe(0);
  });

  it("escola vazia com os pesos padrão: só o relacionamento conta (zero)", () => {
    const h = health({ id: "x" }, ctx());
    expect(h.score).toBe(0);
    expect(h.cobertura).toBeCloseTo(0.15);
    expect(h.status).toBe("Em risco");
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
  });

  it("faixas: Atenção de 40 a 69, Em risco abaixo de 40", () => {
    const st = (acesso: number) =>
      health(escolaSaudavel({ uso: { acessoSemanal: acesso }, nps: null, csat: null, pessoas: {}, interacoes: [] }), ctx());
    // só uso (40) e relac (15, valor 0): score = acesso×40/55
    expect(st(96).score).toBe(70);
    expect(st(96).status).toBe("Saudável");
    expect(st(95).status).toBe("Atenção");
    expect(st(55).status).toBe("Atenção"); // 40
    expect(st(54).status).toBe("Em risco"); // 39
  });
});
