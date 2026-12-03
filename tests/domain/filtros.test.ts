import { describe, expect, it } from "vitest";
import { avaliar, ROTINAS, rotinaSeAplica, type EscolaAgg } from "../../src/domain/index.js";
import { ctx, escolaSaudavel } from "./helpers.js";

const regras = (e: EscolaAgg) => new Set([...avaliar([e], ctx()).quero.values()].map((t) => t.regra));

describe("Filtros de fase (item 6)", () => {
  it("as rotinas impl não rodam fora da Implantação", () => {
    // sem passagem e com assinatura: dispararia "passagem" e "cadastro" se estivesse em Implantação
    const e = escolaSaudavel({ fase: "Acompanhamento", impl: {}, dataAssinatura: "2026-11-30" });
    const r = regras(e);
    for (const rot of ROTINAS.filter((x) => x.impl)) expect(r.has(rot.id)).toBe(false);
    expect(regras({ ...e, fase: "Implantação" }).has("passagem")).toBe(true);
    for (const rot of ROTINAS.filter((x) => x.impl)) {
      expect(rotinaSeAplica(rot, { ...e, fase: "Adoção" }, ctx())).toBe(false);
      expect(rotinaSeAplica(rot, { ...e, fase: "Implantação" }, ctx())).toBe(true);
    }
  });

  it("as rotinas semImpl não rodam dentro da Implantação", () => {
    const risco = escolaSaudavel({ chamadoRecorrente: true, impl: { passagem: "2026-01-11" } });
    expect(regras({ ...risco, fase: "Acompanhamento" }).has("risco")).toBe(true);
    expect(regras({ ...risco, fase: "Implantação" }).has("risco")).toBe(false);

    const atencao = escolaSaudavel({ uso: { acessoSemanal: 30 }, nps: null, csat: null });
    expect(regras({ ...atencao, fase: "Acompanhamento" }).has("atencao")).toBe(true);
    expect(regras({ ...atencao, fase: "Implantação" }).has("atencao")).toBe(false);
  });

  it("fase vazia ou desconhecida conta como Implantação", () => {
    const e = escolaSaudavel({ fase: null, impl: {}, dataAssinatura: "2026-11-30" });
    expect(regras(e).has("passagem")).toBe(true);
    expect(regras({ ...e, fase: "Qualquer" }).has("passagem")).toBe(true);
  });
});
