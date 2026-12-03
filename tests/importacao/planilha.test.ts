import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  chaveEscola,
  converter,
  data,
  fasePlanilha,
  lerPlanilha,
  numero,
  somarAnos,
  statusRenovacao,
} from "../../src/importacao/planilha.js";

/** Planilha mínima com o mesmo leiaute da "Controle - CS Pedagógico" (dados fictícios). */
function planilhaExemplo() {
  const wb = new ExcelJS.Workbook();
  const aba = (nome: string, cabecalho: number, colunas: (string | null)[], linhas: unknown[][]) => {
    const ws = wb.addWorksheet(nome);
    ws.getRow(cabecalho).values = colunas; // posição 0 = coluna A
    linhas.forEach((l, i) => (ws.getRow(cabecalho + 1 + i).values = l as ExcelJS.CellValue[]));
  };
  aba(
    "Config",
    3,
    ["Parametro", "Valor"],
    [
      ["Uso_Ideal flex", 50],
      ["Uso_Ideal semestral", 40],
      ["Uso_Ideal anual", 20],
    ],
  );
  aba(
    "Onboarding",
    3,
    ["Escola", "Plataforma_Ativa", "Embarque Concluido", "Primeira Formacão Concluida", "Segunda Formacão Concluida"],
    [
      ["Colégio Dôminus", "Sim", "Sim", "Não", "Não"],
      ["Colégio Alfa - Diagnóstico EM", "Sim", "Sim", "Sim", "Sim"],
      ["Escola Nova", "Sim", "Sim", "Sim", "Não"],
    ],
  );
  aba(
    "ACV - Potencial",
    3,
    ["Escola", "Series", "Expansão", "Vigencia_anos", "Data Renovação", "ACV_Atual", "Potencial_Expansao", "Objetivo "],
    [
      ["Colégio Dôminos", "2ª", "9º,  1ª", 1, new Date(Date.UTC(2026, 0, 10)), 1758.9, 7040, "Expansão+ Renovação + 5%"],
      ["Escola Nova", "1ª", null, 1, "20/05/2027", 5000, null, null],
      ["Total", null, null, null, null, 6758.9],
    ],
  );
  aba(
    "CS EStratégico",
    4,
    [
      "Escola",
      "Plano",
      "Fase atual",
      "Prioridade",
      "Uso plataforma",
      "Avaliação qualitativa",
      "Classificação da escola",
      "Pipeline CS",
      "Data Renovação",
      "Mês Prioridade de Renovação",
      "Estratégia de Renovação",
      "Próxima Ação Pedagógica",
      "Data Próx. Ação Pedagógica",
      "Observações",
      "Data última atualização",
    ],
    [
      [
        "Colégio Dominus",
        "Semestral",
        "Fase 2 - Estabilização",
        "Alta",
        "Não iniciou",
        "Direção engajada",
        "🟡 Amarela (Oscilando)",
        "Diagnosticado",
        "18/06/2026",
        "agosto",
        "Definir plano",
        "Live com alunos",
        "23 - Out",
        "Mensagem enviada",
        new Date(Date.UTC(2026, 10, 27)),
      ],
      ["Escola Nova", "Flexivel", "Fase 1 - Onboarding", "Neutra", null, null, null, "Renovado", null, null, null, null, null, null, null],
      [
        "Escola Que Fecha",
        "Anual",
        "Fase 2 - Estabilização",
        "Alta",
        null,
        null,
        null,
        "Colégio fechará as portas",
        "2026-01-10",
        null,
        null,
        null,
        null,
        "Encerra em dezembro",
        new Date(Date.UTC(2026, 9, 15)),
      ],
    ],
  );
  aba(
    "Health",
    3,
    ["Escola", "Plano", "Uso Plataforma_%", "NPS"],
    [[null], ["Colégio Dominus", "Semestral", 0.28], ["Escola Que Fecha", "Anual", "53,4%"], ["Exelente"], ["#REF!"]],
  );
  aba("Tickets", 3, ["Escola", "Quantidade"], [["Colégio Dominus", 3]]);
  const dash = wb.addWorksheet("Dashboard");
  dash.getRow(4).values = ["ACV Atual Total de Contrato", null, null, "Potencial Expansao"];
  dash.getRow(13).values = ["Escola", "Classificação", "Pipeline CS", "ACV Atual", "Novo ACV", "ACV adicional", "Data Renovação"];
  dash.getRow(14).values = ["Colégio Dôminos", "🟡", "Diagnosticado", 1758.9, 1839.8, 80.9];
  dash.getRow(15).values = ["Escola Nova", "🟢", "Renovado", 5000, 9000, null];
  dash.getRow(16).values = ["Total (2 escolas)", null, null, 6758.9, 10839.8, 80.9];
  dash.getRow(18).values = ["Escola", "Pipeline CS", "Próxima Ação", "Data", "ACV Atual", "ACV adicional"];
  dash.getRow(19).values = ["Escola Que Fecha", "Perdido", null, null, 100, 999];
  const nps = wb.addWorksheet("NPS");
  nps.getRow(3).values = [
    "Escola",
    "Momento da pesquisa",
    "NPS - Nota",
    "Classificacao",
    null,
    "Total",
    null,
    null,
    null,
    "Escola",
    "Momento da pesquisa",
    "NPS - Nota",
  ];
  nps.getRow(4).values = [
    "Colégio Dominus",
    "Embarque Pedagógico",
    10,
    "Promotor",
    null,
    null,
    null,
    null,
    null,
    "Colégio Dôminus",
    "Primeiro NPS",
    6,
  ];
  return wb;
}

describe("importação da planilha de controle", () => {
  it("casa os nomes escritos de jeitos diferentes", () => {
    expect(chaveEscola("Colégio Dôminus")).toBe(chaveEscola("Colégio Dominus"));
    expect(chaveEscola("Colégio Dôminos")).toBe("dominus");
    expect(chaveEscola("Colégio Esmeralda")).toBe(chaveEscola("Colégio Esmeraldas"));
    expect(chaveEscola("Médici")).toBe(chaveEscola("Colégio Médici"));
    expect(chaveEscola("Inst. Monsenhor Hipólito")).toBe(chaveEscola("Instituto Monsenhor Hipólito"));
    expect(chaveEscola("Colégio Premium - Santa Clara")).toBe(chaveEscola("Colégio Premium Santa Clara"));
    expect(chaveEscola("Maple Bear ")).toBe(chaveEscola("Maple Bear"));
    expect(chaveEscola("Colégio Tableau Taubaté")).not.toBe(chaveEscola("Colégio Tableau Sorocaba"));
  });

  it("lê datas, números e erros de fórmula", () => {
    expect(data("15/08/2027")).toBe("2027-08-15");
    expect(data("25/6/2026")).toBe("2026-06-25");
    expect(data(new Date(Date.UTC(2026, 0, 10)))).toBe("2026-01-10");
    expect(data("setembro")).toBeNull();
    expect(data("31/02/2026")).toBeNull();
    expect(numero("53,4%")).toBe(53.4);
    expect(numero("1.234,5")).toBe(1234.5);
    expect(numero(43684.61)).toBe(43684.61);
  });

  it("converte a situação da renovação e a fase", () => {
    expect(statusRenovacao("renovado")).toBe("Renovado");
    expect(statusRenovacao("Perdido")).toBe("Não renovado");
    expect(statusRenovacao("Colégio fechará as portas")).toBe("Não renovado");
    expect(statusRenovacao("Aditivo enviado")).toBe("Em assinatura");
    expect(statusRenovacao("Em negociação")).toBe("Em fechamento");
    expect(statusRenovacao("Plano definido")).toBe("Proposta enviada");
    expect(statusRenovacao("Diagnosticado")).toBe("Em aberto");
    expect(statusRenovacao("Sem visibilidade")).toBe("Em aberto");
    expect(fasePlanilha("Fase 1 - Onboarding", "Renovado")).toBe("Implantação");
    expect(fasePlanilha("Fase 2 - Estabilização", "Em aberto")).toBe("Acompanhamento");
    expect(fasePlanilha("Fase 1 - Onboarding", "Não renovado")).toBe("Conclusão e renovação");
  });

  it("junta as abas por escola e ignora Diagnóstico EM, totais e listas de opções", () => {
    const p = lerPlanilha(planilhaExemplo());
    expect(p.escolas.map((e) => e.nome)).toEqual(["Colégio Dominus", "Escola Nova", "Escola Que Fecha"]);
    expect(p.ignoradas.map((i) => i.nome)).toEqual(["Colégio Alfa - Diagnóstico EM", "Exelente"]);
    const dom = p.escolas[0]!;
    expect(dom).toMatchObject({
      abas: ["CS EStratégico", "ACV - Potencial", "Onboarding", "Health", "Tickets", "NPS", "Dashboard"],
      acv: 1758.9,
      series: "2ª",
      expansaoSeries: "9º, 1ª",
      vencimentoCs: "2026-06-18",
      vencimentoAcv: "2026-01-10",
      pipeline: "Diagnosticado",
      usoPct: 28,
      npsPrimeiro: 6, // o "Primeiro NPS", não o do embarque
      tickets: 3,
      dataProximaAcao: "23 - Out",
      ultimaAtualizacao: "2026-11-27",
    });
    expect(p.escolas[2]!.usoPct).toBe(53.4);
  });

  it("converte para o modelo do painel", () => {
    const p = lerPlanilha(planilhaExemplo());
    const [dom, nova, fecha] = p.escolas.map((l) => converter(l, p.usoIdeal));
    expect(dom).toMatchObject({
      nome: "Colégio Dominus",
      plano: "Semestral",
      fase: "Acompanhamento",
      adocaoOk: true,
      etapas: [],
      renovacao: { status: "Em aberto", vencimento: "2026-06-18" },
      uso: { progresso: 28, esperado: 40 },
      nps: 6,
      expansao: "Séries para expandir: 9º, 1ª. Potencial: R$ 7.040. Objetivo: Expansão+ Renovação + 5%.",
    });
    expect(dom!.avisos).toEqual(["vencimento diferente nas abas: 2026-06-18 (CS EStratégico, usado) e 2026-01-10 (ACV)"]);
    expect(dom!.interacao!.data).toBe("2026-11-27");
    expect(dom!.interacao!.resumo).toContain("Próxima ação pedagógica: Live com alunos (23 - Out)");
    expect(dom!.interacao!.resumo).toContain("Tickets: 3");

    // Fase 1: etapas do Onboarding; sem uso informado
    expect(nova).toMatchObject({
      fase: "Implantação",
      adocaoOk: false,
      plano: "Flexível",
      etapas: ["passagem", "ambSol", "ambLib", "boasVindas", "kickoff", "treinamento"],
      renovacao: { status: "Renovado", vencimento: "2027-05-20" },
      uso: null,
      interacao: null,
    });

    // com hoje: renovação aberta com data passada avança pela vigência; renovada ou não renovada fica como está
    const domHoje = converter(p.escolas[0]!, p.usoIdeal, "2026-12-03");
    expect(domHoje.renovacao).toMatchObject({ status: "Em aberto", vencimento: "2027-06-18" });
    expect(domHoje.avisos).toContain("renovação aberta com data passada (2026-06-18): vencimento avançado para 2027-06-18");
    expect(converter(p.escolas[2]!, p.usoIdeal, "2026-12-03").renovacao!.vencimento).toBe("2026-01-10");
    expect(somarAnos("2028-02-29", 1)).toBe("2029-02-28");
    // ACV adicional vem da 1ª tabela de negociações do Dashboard; Maple Bear não entra
    expect(dom!.renovacao).toMatchObject({ novoAcv: 1839.8, acvAdicional: 80.9 });
    expect(fecha!.renovacao).toMatchObject({ novoAcv: null, acvAdicional: null });
    const maple = converter({ ...p.escolas[0]!, chave: "maple bear", nome: "Maple Bear", acvAdicional: 70743.25 }, p.usoIdeal);
    expect(maple.renovacao!.acvAdicional).toBeNull();
    expect(maple.expansao).toContain("Potencial");

    expect(fecha).toMatchObject({
      fase: "Conclusão e renovação",
      renovacao: { status: "Não renovado" },
      saida: { motivo: "Outro" },
      uso: { progresso: 53.4, esperado: 20 },
    });
  });
});
