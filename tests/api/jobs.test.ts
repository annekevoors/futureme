import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { passouDaHora, rodouHoje, rotinaDiaria } from "../../src/jobs/diario.js";
import { FILAS, iniciarFila, type Fila } from "../../src/jobs/fila.js";
import { criarAmbiente, TEM_BANCO, type Ambiente } from "./ambiente.js";

describe("passouDaHora (06:00 em São Paulo)", () => {
  it("usa o fuso America/Sao_Paulo", () => {
    expect(passouDaHora(new Date("2026-12-03T08:59:00Z"))).toBe(false); // 05:59 em SP
    expect(passouDaHora(new Date("2026-12-03T09:00:00Z"))).toBe(true); // 06:00 em SP
    expect(passouDaHora(new Date("2026-12-04T02:30:00Z"))).toBe(true); // 23:30 de 03/12 em SP
  });
});

describe.skipIf(!TEM_BANCO)("rotina diária e fila", () => {
  let A: Ambiente;
  let cs: string;
  let fila: Fila | null = null;

  beforeEach(async () => {
    A = await criarAmbiente();
    cs = await A.entrar("ana@futureme.tech", "Ana");
  });
  afterEach(async () => {
    await fila?.parar();
    fila = null;
    await A.fechar();
  });

  const novaEscola = async (extra: Record<string, unknown> = {}) =>
    (await A.req(cs, "POST", "/api/escolas", { nome: "Escola Diária", motivo: "teste", dataAssinatura: "2026-01-10", fase: "Acompanhamento", ...extra })).json;
  const abertas = async () => (await A.req(cs, "GET", "/api/tarefas?status=aberta")).json as { regra: string; titulo: string }[];
  const dia = (iso: string) => () => new Date(iso);

  it("cria as tarefas que vencem com o tempo, sem ninguém abrir o painel (pronto da etapa 3)", async () => {
    const e = await novaEscola();
    await A.req(cs, "PUT", `/api/escolas/${e.id}/renovacao`, { vencimento: "2027-02-02" }); // 61 dias
    await A.motor();
    expect((await abertas()).some((t) => t.regra === "regua")).toBe(false);

    // dia seguinte, 06:00: nenhuma gravação, só a rotina diária
    A.deps.agora = dia("2026-12-04T09:00:00Z");
    const r = await rotinaDiaria(A.deps);
    expect(r).toMatchObject({ pulou: false, motor: { novas: 1 }, retratos: 1 });
    expect((await abertas()).find((t) => t.regra === "regua")).toMatchObject({ titulo: "Enviar a proposta de renovação" });
    const ex = (await A.req(cs, "GET", "/api/motor/execucoes")).json;
    expect(ex[0]).toMatchObject({ por: "agendado", manual: false, novas: 1 });
  });

  it("é idempotente no mesmo dia e volta a rodar no dia seguinte", async () => {
    await novaEscola();
    expect(await rodouHoje(A.deps)).toBe(false);
    expect((await rotinaDiaria(A.deps)).pulou).toBe(false);
    expect(await rodouHoje(A.deps)).toBe(true);
    expect((await rotinaDiaria(A.deps)).pulou).toBe(true);
    expect((await rotinaDiaria(A.deps, { forcar: true })).motor).toMatchObject({ novas: 0, resolvidas: 0 });
    A.deps.agora = dia("2026-12-04T09:00:00Z");
    expect((await rotinaDiaria(A.deps)).pulou).toBe(false);
    expect(await A.db.healthHistorico.count()).toBe(2); // um retrato por dia
  });

  it("grava o retrato diário do Health Score e expõe o histórico", async () => {
    const e = await novaEscola();
    await A.req(cs, "POST", `/api/escolas/${e.id}/uso`, { acessoSemanal: 50 });
    await rotinaDiaria(A.deps);
    A.deps.agora = dia("2026-12-04T09:00:00Z");
    await A.req(cs, "PATCH", `/api/escolas/${e.id}`, { chamadoRecorrente: true });
    await rotinaDiaria(A.deps);
    const h = (await A.req(cs, "GET", `/api/escolas/${e.id}/health-historico`)).json;
    expect(h).toEqual([
      { data: "2026-12-03", score: 50, status: "Atenção", cobertura: 0.4, criticos: [] },
      { data: "2026-12-04", score: 50, status: "Em risco", cobertura: 0.4, criticos: ["Chamados recorrentes sobre o mesmo problema sem solução"] },
    ]);
  });

  describe("pg-boss", () => {
    const esperar = async (cond: () => Promise<boolean>, ms = 15_000) => {
      const t0 = Date.now();
      while (!(await cond())) {
        if (Date.now() - t0 > ms) throw new Error("tempo esgotado esperando a fila");
        await new Promise((r) => setTimeout(r, 200));
      }
    };

    beforeEach(async () => {
      await A.db.$executeRawUnsafe("DROP SCHEMA IF EXISTS pgboss CASCADE");
    });

    it("na partida, roda a rotina do dia se já passou das 06:00 e ela não rodou", async () => {
      await novaEscola();
      fila = await iniciarFila(() => A.deps, process.env.TEST_DATABASE_URL!, { atrasoSegundos: 1, pollingSegundos: 0.5 });
      await esperar(() => rodouHoje(A.deps));
      expect(await A.db.healthHistorico.count()).toBe(1);
    });

    it("antes das 06:00 a partida não roda nada", async () => {
      A.deps.agora = dia("2026-12-03T08:00:00Z"); // 05:00 em SP
      fila = await iniciarFila(() => A.deps, process.env.TEST_DATABASE_URL!, { atrasoSegundos: 1, pollingSegundos: 0.5 });
      await new Promise((r) => setTimeout(r, 1500));
      expect(await A.db.execucaoMotor.count()).toBe(0);
    });

    it("agenda a rotina diária às 06:00 de São Paulo", async () => {
      fila = await iniciarFila(() => A.deps, process.env.TEST_DATABASE_URL!, { atrasoSegundos: 1, recuperarNaPartida: false });
      const ag = await fila.boss.getSchedules(FILAS.diario);
      expect(ag).toHaveLength(1);
      expect(ag[0]).toMatchObject({ cron: "0 6 * * *", options: expect.objectContaining({ tz: "America/Sao_Paulo" }) });
    });

    it("gatilho por escrita: várias gravações viram uma execução só para a escola", async () => {
      fila = await iniciarFila(() => A.deps, process.env.TEST_DATABASE_URL!, { atrasoSegundos: 1, pollingSegundos: 0.5, recuperarNaPartida: false });
      const e = await novaEscola({ fase: "Implantação", dataAssinatura: "2026-12-01" });
      for (let i = 0; i < 5; i++) fila.agendar(e.id);
      await esperar(async () => (await A.db.tarefa.count({ where: { regra: "passagem" } })) === 1);
      await new Promise((r) => setTimeout(r, 1500));
      const ex = await A.db.execucaoMotor.findMany();
      expect(ex).toHaveLength(1);
      expect(ex[0]).toMatchObject({ por: "gatilho", escopo: [e.id], novas: 1 });
    });
  });
});
