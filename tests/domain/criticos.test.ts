import { describe, expect, it } from "vitest";
import { criticos, health, type EscolaAgg } from "../../src/domain/index.js";
import { ctx, escolaSaudavel } from "./helpers.js";

describe("Eventos críticos (item 2)", () => {
  it("a escola base tem score alto e nenhum evento", () => {
    const h = health(escolaSaudavel(), ctx());
    expect(h.score).toBe(100);
    expect(h.status).toBe("Saudável");
  });

  const casos: [string, Partial<EscolaAgg>][] = [
    ["ponto focal saiu sem substituto", { pontoFocalStatus: "Saiu, sem substituto", pessoas: { pontoFocal: { nome: "Maria" } } }],
    ["3 semanas sem acesso", { uso: { acessoSemanal: 100, progresso: 50, esperado: 50, semanasSemAcesso: 3 } }],
    ["NPS ≤ 6 dado pelo decisor", { nps: { nota: 6, data: "2026-11-20", papel: "Decisor" } }],
    ["chamado recorrente", { chamadoRecorrente: true }],
    ["Adoção vencida sem adocaoOk", { fase: "Adoção", faseDesde: "2026-10-07", adocaoOk: false }], // 57 dias > 56
  ];

  it.each(casos)("%s força Em risco mesmo com score ≥ 90", (_nome, over) => {
    const h = health(escolaSaudavel(over), ctx());
    expect(h.criticos).toHaveLength(1);
    expect(h.score).toBeGreaterThanOrEqual(90);
    expect(h.status).toBe("Em risco");
  });

  it("NPS ≤ 6 de quem não é decisor não é evento crítico", () => {
    expect(criticos(escolaSaudavel({ nps: { nota: 3, papel: "Ponto focal" } }), ctx())).toEqual([]);
  });

  it("2 semanas sem acesso não é evento crítico", () => {
    expect(criticos(escolaSaudavel({ uso: { semanasSemAcesso: 2 } }), ctx())).toEqual([]);
  });

  it("Adoção com exatamente 8 semanas ainda não é evento; com adocaoOk nunca é", () => {
    expect(criticos(escolaSaudavel({ fase: "Adoção", faseDesde: "2026-10-08" }), ctx())).toEqual([]); // 56 dias
    expect(criticos(escolaSaudavel({ fase: "Adoção", faseDesde: "2026-01-01", adocaoOk: true }), ctx())).toEqual([]);
  });
});
