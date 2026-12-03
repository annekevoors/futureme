import { describe, expect, it } from "vitest";
import { avaliar, criticos, emPausa, health, ROTINAS } from "../../src/domain/index.js";
import { ctx, escolaSaudavel, HOJE } from "./helpers.js";

const pausaHoje = [{ de: "2026-12-01", ate: "2026-12-20", descricao: "Recesso" }];

describe("Pausa letiva (item 3)", () => {
  it("emPausa considera de e ate inclusivos", () => {
    expect(emPausa({ id: "x", pausas: [{ de: HOJE, ate: HOJE }] }, HOJE)).toBe(true);
    expect(emPausa({ id: "x", pausas: [{ de: "2026-12-04", ate: "2026-12-10" }] }, HOJE)).toBe(false);
    expect(emPausa({ id: "x", pausas: [{ de: "2026-12-01", ate: null }] }, HOJE)).toBe(false);
  });

  it("as rotinas com pausa não geram tarefas durante a pausa", () => {
    // Em Adoção, com primeira aula feita e sem CSAT, aulas aplicadas e NPS detrator:
    // csat e adocao (pausa) só aparecem fora da pausa; detrator (sem pausa) aparece sempre.
    const base = escolaSaudavel({
      fase: "Adoção",
      faseDesde: "2026-11-20",
      impl: { primeiraAula: "2026-11-20" },
      csat: null,
      nps: { nota: 4, data: "2026-11-30", papel: "Ponto focal" },
      uso: { acessoSemanal: 100, progresso: 50, esperado: 50, aulasAplicadas: 2 },
    });
    const regras = (e: typeof base) => new Set([...avaliar([e], ctx()).quero.values()].map((t) => t.regra));

    const fora = regras(base);
    expect(fora.has("csat")).toBe(true);
    expect(fora.has("adocao")).toBe(true);
    expect(fora.has("detrator")).toBe(true);

    const dentro = regras({ ...base, pausas: pausaHoje });
    for (const r of ROTINAS.filter((r) => r.pausa)) expect(dentro.has(r.id)).toBe(false);
    expect(dentro.has("detrator")).toBe(true);
  });

  it("o evento de semanas sem acesso é ignorado durante a pausa", () => {
    const e = escolaSaudavel({ uso: { acessoSemanal: 100, progresso: 50, esperado: 50, semanasSemAcesso: 4 } });
    expect(criticos(e, ctx())).toHaveLength(1);
    const p = { ...e, pausas: pausaHoje };
    expect(criticos(p, ctx())).toEqual([]);
    expect(health(p, ctx()).status).toBe("Saudável");
  });
});
