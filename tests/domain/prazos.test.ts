import { describe, expect, it } from "vitest";
import {
  addD,
  bizAdd,
  days,
  feriadosNacionais,
  hojeSaoPaulo,
  pascoa,
  prazoEtapa,
  type EscolaAgg,
} from "../../src/domain/index.js";
import { ctx } from "./helpers.js";

describe("Funções de data", () => {
  it("bizAdd: sexta + 1 du = segunda", () => {
    expect(bizAdd("2026-12-04", 1)).toBe("2026-12-07");
    expect(bizAdd("2026-12-04", 1, ctx().feriados)).toBe("2026-12-07");
  });

  it("bizAdd pula feriados nacionais (D6)", () => {
    const f = ctx().feriados;
    expect(bizAdd("2026-12-24", 1, f)).toBe("2026-12-28"); // pula Natal (sex) e o fim de semana
    expect(bizAdd("2026-12-24", 1)).toBe("2026-12-25"); // sem feriados
    expect(bizAdd("2026-11-19", 1, f)).toBe("2026-11-23"); // Consciência Negra (sex)
    expect(bizAdd("2027-03-25", 1, f)).toBe("2027-03-29"); // Sexta-feira Santa 2027
  });

  it("bizAdd com 0 dias devolve a própria data", () => {
    expect(bizAdd("2026-12-05", 0)).toBe("2026-12-05");
  });

  it("days e addD", () => {
    expect(days("2026-12-01", "2026-12-03")).toBe(2);
    expect(days("2026-12-03", "2026-12-01")).toBe(-2);
    expect(days(null, "2026-12-01")).toBeNull();
    expect(addD("2026-02-27", 2)).toBe("2026-03-01");
    expect(addD("2026-03-01", -1)).toBe("2026-02-28");
    // atravessa a mudança de horário sem erro de arredondamento
    expect(days("2026-01-01", "2027-01-01")).toBe(365);
  });

  it("Páscoa e feriados móveis", () => {
    expect(pascoa(2026)).toBe("2026-04-05");
    expect(pascoa(2027)).toBe("2027-03-28");
    const f = feriadosNacionais(2027).map((x) => x.data);
    expect(f).toContain("2027-03-26");
    expect(f).not.toContain("2027-02-08"); // Carnaval é ponto facultativo
    expect(feriadosNacionais(2027, { incluirFacultativos: true }).map((x) => x.data)).toContain("2027-02-08");
  });

  it("hoje em America/Sao_Paulo", () => {
    // 02:00 UTC de 04/12 ainda é 23:00 de 03/12 em São Paulo
    expect(hojeSaoPaulo(new Date("2026-12-04T02:00:00Z"))).toBe("2026-12-03");
    expect(hojeSaoPaulo(new Date("2026-12-04T03:00:00Z"))).toBe("2026-12-04");
  });
});

describe("Prazo de cada etapa (item 4, seção 4.3)", () => {
  const c = ctx();
  const e: EscolaAgg = {
    id: "e1",
    dataAssinatura: "2026-12-04", // sexta
    impl: {
      passagem: "2026-12-07", // segunda
      ambSol: "2026-12-08",
      ambLib: "2026-12-10", // quinta
      boasVindas: "2026-12-11",
      kickoff: "2026-12-16",
    },
    calendario: { primeiraAulaAgendada: "2027-02-08" },
  };

  it.each([
    ["passagem", "2026-12-07"], // assinatura + 1 du
    ["ambSol", "2026-12-08"], // passagem + 1 du
    ["ambLib", "2026-12-11"], // ambSol + 3 du
    ["boasVindas", "2026-12-11"], // ambLib + 1 du
    ["kickoff", "2026-12-18"], // boasVindas + 7 dias corridos
    ["treinamento", "2026-12-23"], // kickoff + 7 dias corridos
    ["cadastro", "2027-01-03"], // assinatura + 30 dias corridos
    ["primeiraAula", "2027-02-08"], // data agendada
  ] as const)("%s → %s", (k, esperado) => {
    expect(prazoEtapa(e, k, c)).toBe(esperado);
  });

  it("sem a etapa anterior, a etapa não tem prazo", () => {
    const vazia: EscolaAgg = { id: "e2", dataAssinatura: "2026-12-04" };
    expect(prazoEtapa(vazia, "ambSol", c)).toBeNull();
    expect(prazoEtapa(vazia, "ambLib", c)).toBeNull();
    expect(prazoEtapa(vazia, "boasVindas", c)).toBeNull();
    expect(prazoEtapa(vazia, "kickoff", c)).toBeNull();
    expect(prazoEtapa(vazia, "treinamento", c)).toBeNull();
    expect(prazoEtapa(vazia, "primeiraAula", c)).toBeNull();
  });

  it("sem data de assinatura, nenhum prazo", () => {
    expect(prazoEtapa({ id: "e3" }, "passagem", c)).toBeNull();
  });

  it("prazoCadastro vem da configuração", () => {
    expect(prazoEtapa(e, "cadastro", ctx({ config: { prazoCadastro: 45 } }))).toBe("2027-01-18");
  });

  it("feriado no meio do prazo em dias úteis", () => {
    // ambSol na terça 22/12 + 3 du: 23, 24, (25 Natal), 28
    expect(prazoEtapa({ id: "e4", dataAssinatura: "2026-12-01", impl: { ambSol: "2026-12-22" } }, "ambLib", c)).toBe("2026-12-28");
  });
});
