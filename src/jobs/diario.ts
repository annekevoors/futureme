/**
 * Rotina diária (06:00 em São Paulo): roda o motor para todas as escolas e grava o retrato
 * do Health Score de cada uma em `health_historico`. É idempotente: rodar duas vezes no mesmo
 * dia não cria tarefas novas e só regrava o retrato do dia.
 */
import { health, hojeSaoPaulo } from "../domain/index.js";
import { carregarEscolas } from "../db/escolas.js";
import { dataBanco, STATUS_HEALTH } from "../db/mapeamento.js";
import { ctxAtual, type Deps } from "../servicos/base.js";
import { rodarMotor, type ResultadoMotor } from "../servicos/motor.js";

export const HORA_DIARIA = 6;

/** Grava (ou regrava) o retrato de hoje de todas as escolas. Devolve quantas escolas. */
export async function gravarRetratoHealth(d: Deps): Promise<number> {
  const ctx = await ctxAtual(d);
  const dia = dataBanco(ctx.hoje)!;
  const escolas = await carregarEscolas(d.db);
  await d.db.$transaction(
    escolas.map((e) => {
      const h = health(e.agg, ctx);
      const v = {
        score: h.score,
        status: STATUS_HEALTH.paraEnum(h.status),
        cobertura: Math.round(h.cobertura * 1000) / 1000,
        criticos: h.criticos,
      };
      return d.db.healthHistorico.upsert({
        where: { escolaId_data: { escolaId: e.doc.id, data: dia } },
        create: { escolaId: e.doc.id, data: dia, ...v },
        update: v,
      });
    }),
  );
  return escolas.length;
}

/** A rotina diária de hoje já rodou? (execução "agendado" com data de hoje em São Paulo) */
export async function rodouHoje(d: Deps): Promise<boolean> {
  const ultima = await d.db.execucaoMotor.findFirst({ where: { por: "agendado" }, orderBy: { em: "desc" }, select: { em: true } });
  return !!ultima && hojeSaoPaulo(ultima.em) === hojeSaoPaulo(d.agora());
}

/** Já passou das 06:00 em São Paulo? */
export function passouDaHora(agora: Date, hora = HORA_DIARIA): boolean {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hourCycle: "h23" }).format(agora));
  return h >= hora;
}

export interface ResultadoDiario {
  pulou: boolean;
  motor?: ResultadoMotor;
  retratos?: number;
}

/**
 * Executa a rotina diária. Sem `forcar`, pula se já rodou hoje — assim o agendamento do
 * pg-boss e a recuperação na partida do servidor podem disparar juntos sem efeito duplo.
 */
export async function rotinaDiaria(d: Deps, op: { forcar?: boolean } = {}): Promise<ResultadoDiario> {
  if (!op.forcar && (await rodouHoje(d))) return { pulou: true };
  const motor = await rodarMotor(d, { ator: "agendado" });
  const retratos = await gravarRetratoHealth(d);
  return { pulou: false, motor, retratos };
}
