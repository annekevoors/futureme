import { describe, expect, it } from "vitest";
import {
  faseInicial,
  hsChave,
  hsNome,
  planejarSync,
  type EscolaHs,
  type NegocioHs,
} from "../../src/domain/index.js";
import { HOJE } from "./helpers.js";

const COMERCIAL = "28258223";
const CS = "46696500";

const negocio = (over: Partial<NegocioHs> & { id: string }): NegocioHs => ({
  nome: "Colégio Exemplo",
  valor: 50000,
  fechamento: "2026-11-20T15:00:00Z",
  criacao: "2026-11-10T12:00:00Z",
  donoId: null,
  etapa: "168964269",
  pipeline: COMERCIAL,
  modificado: "2026-12-01T10:00:00Z",
  empresaId: null,
  ...over,
});
const comercial = (id: string, over: Partial<NegocioHs> = {}) => negocio({ id, pipeline: COMERCIAL, etapa: "168964269", donoId: "vend1", ...over });
const deCs = (id: string, over: Partial<NegocioHs> = {}) =>
  negocio({ id, pipeline: CS, etapa: "103948303", donoId: "cs1", criacao: "2026-11-21T09:00:00Z", ...over });

const escola = (over: Partial<EscolaHs> & { id: string }): EscolaHs => ({
  nome: "Colégio Exemplo",
  acv: null,
  dataAssinatura: null,
  passagem: null,
  renovacaoStatus: null,
  saidaEm: null,
  vinculos: [],
  ...over,
});

describe("nome e chave do negócio", () => {
  it("tira etiquetas, anos e vírgulas sobrando", () => {
    expect(hsNome("[CRESCER 2026] Colégio Ágape, 2027,")).toBe("Colégio Ágape");
    expect(hsNome("Colégio Ágape, unidade Centro - 2026")).toBe("Colégio Ágape, unidade Centro");
  });
  it("a chave usa o texto antes da vírgula, sem acentos e em minúsculas", () => {
    expect(hsChave("[CRESCER 2026] Colégio Ágape, unidade Centro")).toBe("colegio agape");
    expect(hsChave("Tableau, Taubaté")).toBe(hsChave("Tableau, Sorocaba"));
  });
});

describe("planejarSync (item 9)", () => {
  it("negócio comercial e negócio de CS da mesma escola viram uma escola só", () => {
    // o de CS vem primeiro na lista, mas o comercial é processado antes
    const p = planejarSync([], [deCs("200", { nome: "Colégio Exemplo" }), comercial("100", { nome: "[CRESCER 2026] Colégio Exemplo, 2026" })], HOJE);
    expect(p.novas).toHaveLength(1);
    expect(p.novas[0]!.ref).toBe("hs-100");
    expect(p.atualizacoes.map((a) => [a.escola, a.negocio.id])).toEqual([
      ["hs-100", "100"],
      ["hs-100", "200"],
    ]);
  });

  it("o dono do negócio comercial vira vendedor, nunca CS; o dono do negócio de CS vira o CS", () => {
    const p = planejarSync([], [comercial("100"), deCs("200")], HOJE);
    expect(p.atualizacoes[0]!.campos).toMatchObject({ vendedorDonoId: "vend1" });
    expect(p.atualizacoes[0]!.campos.csDonoId).toBeUndefined();
    expect(p.atualizacoes[1]!.campos).toMatchObject({ csDonoId: "cs1" });
    expect(p.atualizacoes[1]!.campos.vendedorDonoId).toBeUndefined();
  });

  it("o estágio Não renovado preenche saida.em", () => {
    const e = escola({ id: "e1", vinculos: [{ dealId: "200", pipeline: CS, empresaId: null }], renovacaoStatus: "Em fechamento" });
    const p = planejarSync([e], [deCs("200", { etapa: "1219677090" })], HOJE);
    expect(p.atualizacoes[0]!.campos).toMatchObject({ renovacaoStatus: "Não renovado", saidaEm: HOJE });
    // saida.em já preenchida não muda
    const p2 = planejarSync([{ ...e, saidaEm: "2026-11-30" }], [deCs("200", { etapa: "1219677090" })], HOJE);
    expect(p2.atualizacoes[0]!.campos.saidaEm).toBeUndefined();
    // escola nova já em Não renovado
    const p3 = planejarSync([], [deCs("300", { etapa: "1219677090", modificado: "2026-11-15T10:00:00Z" })], HOJE);
    expect(p3.novas[0]).toMatchObject({ fase: "Conclusão e renovação", renovacaoStatus: "Não renovado", saidaEm: "2026-11-15" });
  });

  it("escola da base em Reunião bimestral 2 entra em Acompanhamento com as etapas marcadas", () => {
    const p = planejarSync([], [deCs("200", { etapa: "96399428", fechamento: "2025-02-10", criacao: "2025-02-12T10:00:00Z" })], HOJE);
    const n = p.novas[0]!;
    expect(n).toMatchObject({ fase: "Acompanhamento", faseDesde: HOJE, adocaoOk: true, dataAssinatura: "2025-02-10" });
    expect(n.etapas).toEqual({
      passagem: "2025-02-12",
      ambSol: "2025-02-10",
      ambLib: "2025-02-10",
      boasVindas: "2025-02-10",
      kickoff: "2025-02-10",
      treinamento: "2025-02-10",
      cadastro: "2025-02-10",
      primeiraAula: "2025-02-10",
    });
  });

  it("negócio criado há mais de 120 dias nunca entra como Implantação", () => {
    const embarque = (criacao: string) => deCs("1", { etapa: "103948305", criacao, fechamento: null });
    expect(faseInicial(embarque("2026-08-05T10:00:00Z"), HOJE)).toBe("Implantação"); // 120 dias
    expect(faseInicial(embarque("2026-08-04T10:00:00Z"), HOJE)).toBe("Acompanhamento"); // 121 dias
    expect(faseInicial(comercial("2", { criacao: "2025-01-01" }), HOJE)).toBe("Acompanhamento");
    const p = planejarSync([], [embarque("2026-11-25T10:00:00Z")], HOJE);
    expect(p.novas[0]).toMatchObject({ fase: "Implantação", adocaoOk: false, etapas: { passagem: "2026-11-25" } });
  });

  it("dois negócios do mesmo pipeline nunca são unidos pelo nome", () => {
    const p = planejarSync([], [deCs("1", { nome: "Tableau, Taubaté" }), deCs("2", { nome: "Tableau, Sorocaba" })], HOJE);
    expect(p.novas.map((n) => n.nome)).toEqual(["Tableau, Taubaté", "Tableau, Sorocaba"]);
    const c = planejarSync([], [comercial("3", { nome: "Tableau" }), comercial("4", { nome: "Tableau" })], HOJE);
    expect(c.novas).toHaveLength(2);
    // e uma escola que já tem negócio de CS não recebe outro de CS pelo nome
    const e = escola({ id: "e1", nome: "Tableau", vinculos: [{ dealId: "1", pipeline: CS, empresaId: null }] });
    expect(planejarSync([e], [deCs("2", { nome: "Tableau" })], HOJE).novas).toHaveLength(1);
    // mas recebe o comercial
    expect(planejarSync([e], [comercial("3", { nome: "Tableau" })], HOJE)).toMatchObject({ novas: [], atualizacoes: [{ escola: "e1" }] });
  });

  it("acha a escola pela empresa associada, mesmo com nome diferente", () => {
    const e = escola({ id: "e1", nome: "Escola Alfa", vinculos: [{ dealId: "100", pipeline: COMERCIAL, empresaId: "emp9" }] });
    const p = planejarSync([e], [deCs("200", { nome: "Rede Alfa - Unidade 1", empresaId: "emp9" })], HOJE);
    expect(p).toMatchObject({ novas: [], atualizacoes: [{ escola: "e1", ehCs: true }] });
  });

  it("um negócio ligado a mais de uma escola atualiza todas", () => {
    const v = [{ dealId: "500", pipeline: CS, empresaId: null }];
    const p = planejarSync(
      [escola({ id: "sigma", nome: "Sigma", vinculos: v }), escola({ id: "dominus", nome: "Dominus", vinculos: v })],
      [deCs("500", { nome: "Sigma e Dominus", etapa: "103948306" })],
      HOJE,
    );
    expect(p.novas).toHaveLength(0);
    expect(p.atualizacoes.map((a) => [a.escola, a.campos.renovacaoStatus, a.campos.csDonoId])).toEqual([
      ["sigma", "Renovado", "cs1"],
      ["dominus", "Renovado", "cs1"],
    ]);
  });

  it("nome, ACV e assinatura só são preenchidos quando estão vazios", () => {
    const v = [{ dealId: "200", pipeline: CS, empresaId: null }];
    const cheia = escola({ id: "e1", nome: "Nome do painel", acv: 42000, dataAssinatura: "2026-10-01", vinculos: v });
    expect(planejarSync([cheia], [deCs("200", { nome: "Outro", valor: 99000 })], HOJE).atualizacoes[0]!.campos).toEqual({
      csDonoId: "cs1",
      passagem: "2026-11-21",
    });
    const vazia = escola({ id: "e1", nome: "", vinculos: v });
    expect(planejarSync([vazia], [deCs("200", { nome: "[X] Novo Nome, 2026", valor: 99000.4 })], HOJE).atualizacoes[0]!.campos).toMatchObject({
      nome: "Novo Nome",
      acv: 99000,
      dataAssinatura: "2026-11-20",
    });
  });

  it("passagem: negócio de CS marca a passagem com a createdate só se ainda não houver", () => {
    const e = escola({ id: "e1", vinculos: [{ dealId: "100", pipeline: COMERCIAL, empresaId: null }] });
    expect(planejarSync([e], [deCs("200")], HOJE).atualizacoes[0]!.campos.passagem).toBe("2026-11-21");
    expect(planejarSync([{ ...e, passagem: "2026-11-01" }], [deCs("200")], HOJE).atualizacoes[0]!.campos.passagem).toBeUndefined();
  });

  it("não recria escola excluída no painel", () => {
    const e = escola({ id: "e1", excluida: true, vinculos: [{ dealId: "200", pipeline: CS, empresaId: null }] });
    expect(planejarSync([e], [deCs("200")], HOJE)).toEqual({ novas: [], atualizacoes: [], ignorados: ["200"] });
    // nem junta outro negócio a ela pelo nome
    expect(planejarSync([e], [comercial("100")], HOJE).novas).toHaveLength(1);
  });

  it("é estável: rodar de novo com as escolas já ligadas não cria nada", () => {
    const negocios = [comercial("100"), deCs("200")];
    const e = escola({
      id: "e1",
      acv: 50000,
      dataAssinatura: "2026-11-20",
      passagem: "2026-11-21",
      vinculos: [
        { dealId: "100", pipeline: COMERCIAL, empresaId: null },
        { dealId: "200", pipeline: CS, empresaId: null },
      ],
    });
    const p = planejarSync([e], negocios, HOJE);
    expect(p.novas).toHaveLength(0);
    expect(p.atualizacoes.map((a) => a.campos)).toEqual([{ vendedorDonoId: "vend1" }, { csDonoId: "cs1" }]);
  });
});
