/**
 * Fila de jobs no próprio Postgres (pg-boss), dispensando o Redis.
 *
 * - `motor-diario`: agendado para 06:00 de São Paulo, com `missed: "once"` (se o servidor estava
 *   parado às 06:00, roda uma vez quando voltar). Na partida, também confere se o dia já rodou.
 * - `motor-escola`: gatilho por escrita. Cada gravação manda um job "debounced" por escola;
 *   o worker pega vários de uma vez e roda o motor só para essas escolas.
 * - `motor-todas`: gatilho quando a configuração muda (avalia todas as escolas).
 * - `hubspot-reconciliar`: a cada 30 minutos, lê os negócios modificados desde a última leitura.
 * - `hubspot-negocios`: negócios avisados pelo webhook (o worker junta vários num lote).
 * As filas do HubSpot só são ligadas quando há HUBSPOT_TOKEN.
 */
import { PgBoss } from "pg-boss";
import type { Deps } from "../servicos/base.js";
import { rodarMotor } from "../servicos/motor.js";
import { sincronizarHubspot } from "../servicos/hubspot.js";
import { HORA_DIARIA, passouDaHora, rodouHoje, rotinaDiaria } from "./diario.js";

export const FILAS = {
  diario: "motor-diario",
  escola: "motor-escola",
  todas: "motor-todas",
  hubspotReconciliar: "hubspot-reconciliar",
  hubspotNegocios: "hubspot-negocios",
} as const;
export const CRON_HUBSPOT = "*/30 * * * *";
const TODAS = "*";

export interface Fila {
  /** Agenda o motor para a escola (ou para todas, com null) depois do atraso configurado. */
  agendar: (escolaId: string | null) => void;
  /** Põe na fila os negócios avisados pelo webhook do HubSpot. */
  agendarHubspot: (dealIds: string[]) => void;
  parar: () => Promise<void>;
  boss: PgBoss;
}

export interface OpcoesFila {
  /** Segundos de espera do gatilho por escrita (junta gravações seguidas). */
  atrasoSegundos: number;
  /** Cron da rotina diária (padrão 06:00). */
  cron?: string;
  /** Intervalo de busca de jobs dos workers, em segundos (testes usam valores baixos). */
  pollingSegundos?: number;
  /** Na partida, roda a rotina diária se já passou das 06:00 e o dia ainda não rodou. */
  recuperarNaPartida?: boolean;
}

export async function iniciarFila(getDeps: () => Deps, url: string, op: OpcoesFila): Promise<Fila> {
  const boss = new PgBoss({ connectionString: url });
  boss.on("error", (e) => console.error("pg-boss", e));
  await boss.start();
  for (const nome of Object.values(FILAS)) await boss.createQueue(nome);

  await boss.schedule(FILAS.diario, op.cron ?? `0 ${HORA_DIARIA} * * *`, null, { tz: "America/Sao_Paulo", missed: "once" });

  const polling = { pollingIntervalSeconds: op.pollingSegundos ?? 2 };
  await boss.work(FILAS.diario, polling, async () => {
    const r = await rotinaDiaria(getDeps());
    console.log("rotina diária", r.pulou ? "(já tinha rodado hoje)" : r);
  });
  await boss.work<{ escolaId: string }>(FILAS.escola, { ...polling, batchSize: 50 }, async (jobs) => {
    const ids = [...new Set(jobs.map((j) => j.data.escolaId))];
    await rodarMotor(getDeps(), { escopo: ids, ator: "gatilho" });
  });
  await boss.work(FILAS.todas, polling, async () => {
    await rodarMotor(getDeps(), { ator: "gatilho" });
  });

  if (getDeps().hubspot) {
    await boss.schedule(FILAS.hubspotReconciliar, CRON_HUBSPOT, null, { tz: "America/Sao_Paulo" });
    await boss.work(FILAS.hubspotReconciliar, polling, async () => {
      const r = await sincronizarHubspot(getDeps(), { tipo: "incremental", por: "agendado" });
      if (r.novas || r.atualizadas) console.log("hubspot", r);
    });
    await boss.work<{ dealIds: string[] }>(FILAS.hubspotNegocios, { ...polling, batchSize: 100 }, async (jobs) => {
      const ids = [...new Set(jobs.flatMap((j) => j.data.dealIds ?? []))];
      if (ids.length) await sincronizarHubspot(getDeps(), { tipo: "webhook", por: "webhook", dealIds: ids });
    });
  } else {
    await boss.unschedule(FILAS.hubspotReconciliar).catch(() => undefined);
  }

  if (op.recuperarNaPartida !== false) {
    const d = getDeps();
    if (passouDaHora(d.agora()) && !(await rodouHoje(d))) await boss.send(FILAS.diario, {});
  }

  const s = Math.max(1, Math.round(op.atrasoSegundos));
  return {
    boss,
    agendar(escolaId) {
      const p =
        escolaId == null
          ? boss.sendDebounced(FILAS.todas, {}, null, s, TODAS)
          : boss.sendDebounced(FILAS.escola, { escolaId }, null, s, escolaId);
      p.catch((e) => console.error("fila: não foi possível agendar o motor", e));
    },
    agendarHubspot(dealIds) {
      boss.send(FILAS.hubspotNegocios, { dealIds }).catch((e) => console.error("fila: não foi possível agendar o HubSpot", e));
    },
    parar: () => boss.stop({ graceful: true, timeout: 10_000 }),
  };
}
