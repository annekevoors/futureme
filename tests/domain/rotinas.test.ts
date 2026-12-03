import { describe, expect, it } from "vitest";
import { avaliar, ROTINA_POR_ID, type EscolaAgg } from "../../src/domain/index.js";
import { ctx, escolaSaudavel } from "./helpers.js";

const tarefas = (e: EscolaAgg, hoje?: string) => [...avaliar([e], ctx(hoje ? { hoje } : {})).quero.values()];
const daRegra = (e: EscolaAgg, regra: string, hoje?: string) => tarefas(e, hoje).filter((t) => t.regra === regra);

describe("adocao (item 7)", () => {
  const adocao = (aulas: number) =>
    escolaSaudavel({ fase: "Adoção", faseDesde: "2026-11-20", uso: { acessoSemanal: 100, aulasAplicadas: aulas } });

  it("com 5 aulas aplicadas gera só a tarefa da aula 4", () => {
    const t = daRegra(adocao(5), "adocao");
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({
      chave: "a_adocao_e1_aula4",
      t: "Contato com o ponto focal após a aula 4",
      w: "A escola já aplicou 5 aulas. Entender como foram e o que travou.",
      p: "2026-12-07",
      fixo: true,
    });
  });

  it("com 1 aula não gera nada; com 2 gera a aula 2; com 9 gera a aula 6", () => {
    expect(daRegra(adocao(1), "adocao")).toHaveLength(0);
    expect(daRegra(adocao(2), "adocao")[0]!.c).toBe("aula2");
    expect(daRegra(adocao(9), "adocao")[0]!.c).toBe("aula6");
  });

  it("fora da Adoção não gera nada", () => {
    expect(daRegra({ ...adocao(5), fase: "Acompanhamento" }, "adocao")).toHaveLength(0);
  });
});

describe("saida (item 8, bug corrigido da seção 6.1)", () => {
  const naoRenovada = (over: Partial<EscolaAgg> = {}) =>
    escolaSaudavel({
      renovacao: { status: "Não renovado", vencimento: "2026-12-31" },
      saida: { em: "2026-12-01" },
      nps: { nota: 2, data: "2026-11-30", papel: "Decisor" },
      chamadoRecorrente: true,
      ...over,
    });

  it("escola Não renovado sem motivo gera a conversa de saída", () => {
    const t = daRegra(naoRenovada(), "saida");
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({
      chave: "a_saida_e1_motivo",
      t: "Conversa de saída com o decisor e motivo registrado",
      p: "2026-12-08", // saida.em (ter) + 5 du
      r: "CS",
    });
  });

  it("escola Não renovado é avaliada só pela rotina saida", () => {
    // NPS detrator e evento crítico dispariam detrator e risco numa escola ativa
    const regras = new Set(tarefas(naoRenovada()).map((t) => t.regra));
    expect([...regras]).toEqual(["saida"]);
    const ativa = new Set(tarefas(naoRenovada({ renovacao: { status: "Em aberto" } })).map((t) => t.regra));
    expect(ativa.has("detrator")).toBe(true);
    expect(ativa.has("risco")).toBe(true);
    expect(ativa.has("saida")).toBe(false);
  });

  it("com motivo registrado não pede a conversa; com 175 dias pede a reconquista", () => {
    const e = naoRenovada({ saida: { em: "2026-06-11", motivo: "Preço" } }); // 175 dias
    const t = daRegra(e, "saida");
    expect(t.map((x) => x.c)).toEqual(["reconquista"]);
    expect(t[0]).toMatchObject({ p: "2026-12-10", w: "Saída em 11/06/2026. Motivo: Preço." });
    expect(daRegra(naoRenovada({ saida: { em: "2026-06-12", motivo: "Preço" } }), "saida")).toHaveLength(0);
  });

  it("sem saida.em, o prazo da conversa conta de hoje", () => {
    expect(daRegra(naoRenovada({ saida: null }), "saida")[0]!.p).toBe("2026-12-10");
  });
});

describe("demais rotinas (conferência dos gatilhos)", () => {
  const impl = (over: Partial<EscolaAgg>): EscolaAgg => ({ id: "i", fase: "Implantação", dataAssinatura: "2026-11-02", ...over });

  it("boasvindas: liga 2 du após o e-mail sem agendamento", () => {
    const e = impl({ impl: { passagem: "x", ambSol: "x", ambLib: "x", boasVindas: "2026-12-01" } as never });
    expect(daRegra(e, "boasvindas")[0]).toMatchObject({ c: "ligar", p: "2026-12-03" });
    expect(daRegra(e, "boasvindas", "2026-12-02")).toHaveLength(0);
    expect(daRegra({ ...e, impl: { ...e.impl, kickoffAgendado: "2026-12-02" } }, "boasvindas")).toHaveLength(0);
  });

  it("cadastro: aparece 7 dias antes do menor prazo entre 30 dias e a primeira aula", () => {
    const e = impl({ dataAssinatura: "2026-11-20" }); // prazo 20/12
    expect(daRegra(e, "cadastro")).toHaveLength(0); // faltam 17 dias
    const comAula = { ...e, calendario: { primeiraAulaAgendada: "2026-12-09" } };
    expect(daRegra(comAula, "cadastro")[0]).toMatchObject({ p: "2026-12-09", r: "Escola + CS" });
  });

  it("primeiraaula: aparece 3 dias antes da data agendada", () => {
    expect(daRegra(impl({ calendario: { primeiraAulaAgendada: "2026-12-06" } }), "primeiraaula")).toHaveLength(1);
    expect(daRegra(impl({ calendario: { primeiraAulaAgendada: "2026-12-07" } }), "primeiraaula")).toHaveLength(0);
  });

  it("csat: só até 60 dias depois da primeira aula", () => {
    const e = escolaSaudavel({ impl: { primeiraAula: "2026-10-04" }, csat: null }); // 60 dias
    expect(daRegra(e, "csat")[0]).toMatchObject({ t: "Enviar o CSAT da primeira aula", p: "2026-10-06" });
    expect(daRegra({ ...e, impl: { primeiraAula: "2026-10-03" } }, "csat")).toHaveLength(0); // 61 dias
    expect(daRegra({ ...e, impl: { primeiraAula: "2026-12-03" } }, "csat")).toHaveLength(1); // no dia
    expect(daRegra({ ...e, csat: { nota: 4 } }, "csat")).toHaveLength(0);
  });

  it("nps: só entre 83 e 180 dias depois da primeira aula", () => {
    const e = escolaSaudavel({ impl: { primeiraAula: "2026-09-11" }, nps: null }); // 83 dias
    expect(daRegra(e, "nps")[0]).toMatchObject({ p: "2026-12-10" });
    expect(daRegra({ ...e, impl: { primeiraAula: "2026-09-12" } }, "nps")).toHaveLength(0); // 82 dias
    expect(daRegra({ ...e, impl: { primeiraAula: "2026-06-06" } }, "nps")).toHaveLength(1); // 180 dias
    expect(daRegra({ ...e, impl: { primeiraAula: "2026-06-05" } }, "nps")).toHaveLength(0); // 181 dias
  });

  it("plantao: sem plantão registrado, conta da data mais recente entre a primeira aula e fase_desde", () => {
    // primeira aula antiga, mas a escola entrou em Acompanhamento há 32 dias: ainda não é hora
    const e = escolaSaudavel({ faseDesde: "2026-11-01", impl: { primeiraAula: "2026-06-01" }, calendario: { plantao: "Bimestral" } });
    expect(daRegra(e, "plantao")).toHaveLength(0);
    // fase_desde há 60 dias: dispara, contando de fase_desde
    expect(daRegra({ ...e, faseDesde: "2026-10-04" }, "plantao")[0]).toMatchObject({
      c: "2026-10-04",
      t: "Plantão de dúvidas (bimestral)",
    });
    // primeira aula mais recente que fase_desde: conta da primeira aula
    const adocao = escolaSaudavel({
      fase: "Adoção",
      faseDesde: "2026-09-01",
      impl: { primeiraAula: "2026-10-10" },
      calendario: { plantao: "Bimestral" },
    });
    expect(daRegra(adocao, "plantao")).toHaveLength(0); // 54 dias da primeira aula
    expect(daRegra(adocao, "plantao", "2026-12-09")[0]).toMatchObject({ c: "2026-10-10" });
    // com plantão registrado, vale o último plantão
    const comPlantao = { ...e, faseDesde: "2026-06-01", interacoes: [{ data: "2026-10-20", tipo: "Plantão de dúvidas" as const }] };
    expect(daRegra(comPlantao, "plantao")).toHaveLength(0); // 44 dias do plantão
  });

  it("detrator: NPS 0 também conta como nota", () => {
    expect(daRegra(escolaSaudavel({ nps: { nota: 0, data: "2026-12-01" } }), "detrator")[0]).toMatchObject({
      t: "Retorno ao detrator de NPS (0)",
      p: "2026-12-03",
    });
  });

  it("troca: some quando há interação desde a troca", () => {
    const e = escolaSaudavel({ trocaEm: "2026-11-30", interacoes: [{ data: "2026-11-25" }] });
    expect(daRegra(e, "troca")[0]).toMatchObject({ p: "2026-12-03" });
    expect(daRegra({ ...e, interacoes: [{ data: "2026-11-30" }] }, "troca")).toHaveLength(0);
  });

  it("resultados e plantao: 60 ou 90 dias desde a última", () => {
    const e = escolaSaudavel({
      faseDesde: "2026-09-20",
      calendario: { organizacao: "Bimestral", plantao: "Bimestral" },
      impl: { primeiraAula: "2026-08-04" },
    }); // 74 dias
    expect(daRegra(e, "resultados")[0]).toMatchObject({ c: "2026-09-20", t: "Reunião de resultados (bimestral)" });
    expect(daRegra({ ...e, calendario: { organizacao: "Trimestral" } }, "resultados")).toHaveLength(0);
    expect(daRegra(e, "plantao")[0]).toMatchObject({ c: "2026-09-20", t: "Plantão de dúvidas (bimestral)" });
    expect(daRegra({ ...e, calendario: { plantao: "Trimestral" } }, "plantao")).toHaveLength(0);
    expect(daRegra({ ...e, calendario: { plantao: "Trimestral" } }, "plantao", "2026-12-19")[0]).toMatchObject({
      t: "Plantão de dúvidas (trimestral)",
    });
    expect(daRegra({ ...e, calendario: { plantao: "Conforme a necessidade" } }, "plantao")).toHaveLength(0);
  });

  it("janela e regua", () => {
    const e = escolaSaudavel({
      calendario: { decisaoParceiros: "2027-02-01" },
      renovacao: { vencimento: "2027-01-02", status: "Em aberto" },
    });
    expect(daRegra(e, "janela")[0]).toMatchObject({ c: "2027-02-01" });
    expect(daRegra(e, "regua").map((t) => t.c)).toEqual(["60:2027-01-02", "30:2027-01-02"]);
    expect(daRegra({ ...e, renovacao: { vencimento: "2027-01-02", status: "Em assinatura" } }, "regua")).toHaveLength(0);
    expect(daRegra({ ...e, renovacao: { vencimento: "2027-01-02", status: "Proposta enviada" } }, "regua").map((t) => t.c)).toEqual([
      "30:2027-01-02",
    ]);
  });

  it("todas as 20 rotinas da seção 6.2 existem", () => {
    expect(Object.keys(ROTINA_POR_ID)).toHaveLength(20);
  });
});
