import { describe, expect, it } from "vitest";
import { aplicarAcao, mudarFase, mudarStatusRenovacao, registrarEtapa } from "../../src/domain/index.js";
import { ctx } from "./helpers.js";

describe("Fase (seção 5.1)", () => {
  it("registrar a primeira aula passa a escola para Adoção, com faseDesde = dia do registro", () => {
    expect(registrarEtapa({ id: "e", fase: "Implantação" }, "primeiraAula", "2026-12-02", "2026-12-03")).toEqual({
      impl: { primeiraAula: "2026-12-02" },
      fase: "Adoção",
      faseDesde: "2026-12-03",
    });
  });

  it("fora da Implantação, registrar a primeira aula não muda a fase", () => {
    expect(registrarEtapa({ id: "e", fase: "Acompanhamento" }, "primeiraAula", "2026-12-02", "2026-12-03")).toEqual({ impl: { primeiraAula: "2026-12-02" } });
  });

  it("mudar a fase atualiza faseDesde", () => {
    expect(mudarFase({ id: "e" }, "Acompanhamento", "2026-12-03")).toEqual({ fase: "Acompanhamento", faseDesde: "2026-12-03" });
  });

  it("Não renovado preenche saida.em só se estiver vazio", () => {
    expect(mudarStatusRenovacao({ id: "e" }, "Não renovado", "2026-12-03")).toEqual({ renovacao: { status: "Não renovado" }, saida: { em: "2026-12-03" } });
    expect(mudarStatusRenovacao({ id: "e", saida: { em: "2026-11-01" } }, "Não renovado", "2026-12-03")).toEqual({ renovacao: { status: "Não renovado" } });
  });
});

describe("Ações nas tarefas", () => {
  it("adiar soma 2 du a partir do maior entre o prazo e hoje", () => {
    expect(aplicarAcao({ status: "aberta", prazo: "2026-11-20", adiada: 0 }, "adiar", ctx(), "u")).toEqual({ prazo: "2026-12-07", adiada: 1 });
    expect(aplicarAcao({ status: "aberta", prazo: "2026-12-24", adiada: 1 }, "adiar", ctx(), "u")).toEqual({ prazo: "2026-12-29", adiada: 2 });
  });

  it("feita registra quem e quando", () => {
    expect(aplicarAcao({ status: "aberta", prazo: "2026-12-01", adiada: 0 }, "feita", ctx(), "u1")).toEqual({ status: "feita", feitaEm: "2026-12-03", feitaPor: "u1" });
  });
});
