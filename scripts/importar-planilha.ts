/**
 * Importa a planilha "Controle - CS Pedagógico" para o banco do painel.
 *
 *   npm run importar:planilha -- caminho/da/planilha.xlsx            mostra o que seria feito
 *   npm run importar:planilha -- caminho/da/planilha.xlsx --gravar   grava
 *
 * Pode rodar de novo com uma planilha mais nova: a escola é encontrada pelo nome e os dados da
 * planilha sobrescrevem os do painel (ACV, plano, séries, renovação, uso). Não apaga nada.
 * Grava auditoria com quem = "planilha" e, no fim, roda o motor para todas as escolas.
 * Não envia nada para fora do servidor.
 */
import ExcelJS from "exceljs";
import { lerConfig } from "../src/config.js";
import { criarDb } from "../src/db/client.js";
import { carregarEscola } from "../src/db/escolas.js";
import { FASE, MOTIVO_SAIDA, STATUS_RENOVACAO, dataBanco } from "../src/db/mapeamento.js";
import { addD, hojeSaoPaulo, pd } from "../src/domain/index.js";
import { chaveEscola, converter, lerPlanilha, PREFIXO_INTERACAO, type EscolaImportada } from "../src/importacao/planilha.js";
import { auditar, Eventos, type Ator, type Deps } from "../src/servicos/base.js";
import { rodarMotor } from "../src/servicos/motor.js";

const ATOR: Ator = { id: null, nome: "planilha", papel: "sistema" };

const args = process.argv.slice(2);
const arquivo = args.find((a) => !a.startsWith("--"));
const gravar = args.includes("--gravar");
if (!arquivo) {
  console.error("Uso: npm run importar:planilha -- caminho/da/planilha.xlsx [--gravar]");
  process.exit(1);
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(arquivo);
const planilha = lerPlanilha(wb);

const cfg = lerConfig();
const db = criarDb(cfg.DATABASE_URL);
const d: Deps = { db, cfg, eventos: new Eventos(), agora: () => new Date(), agendarMotor: () => undefined };
const hoje = hojeSaoPaulo(d.agora());
const escolas = planilha.escolas.map((l) => converter(l, planilha.usoIdeal, hoje));
const segunda = addD(hoje, -((pd(hoje)!.getUTCDay() + 6) % 7));

const existentes = await db.escola.findMany({ where: { excluidaEm: null }, select: { id: true, nome: true } });
const porChave = new Map(existentes.map((e) => [chaveEscola(e.nome), e.id]));

console.log(
  `Planilha: ${escolas.length} escolas. Uso ideal por plano: flexível ${planilha.usoIdeal.flexivel}%, semestral ${planilha.usoIdeal.semestral}%, anual ${planilha.usoIdeal.anual}%.`,
);
for (const i of planilha.ignoradas) console.log(`  ignorada (${i.aba}): ${i.nome} — ${i.motivo}`);
for (const e of escolas) {
  const acao = porChave.has(e.chave) ? "atualiza" : "cria";
  const r = e.renovacao ? `${e.renovacao.status}${e.renovacao.vencimento ? ` em ${e.renovacao.vencimento}` : ""}` : "sem renovação";
  console.log(
    `  ${acao.padEnd(8)} ${e.nome} · ${e.fase} · ACV ${e.acv ?? "—"} · ${r} · uso ${e.uso ? `${e.uso.progresso}%/${e.uso.esperado ?? "?"}%` : "—"} · NPS ${e.nps ?? "—"}${e.etapas.length ? ` · etapas: ${e.etapas.join(", ")}` : ""}`,
  );
  for (const a of e.avisos) console.log(`           aviso: ${a}`);
}

if (!gravar) {
  console.log("\nNada foi gravado. Para gravar, rode de novo com --gravar.");
  await db.$disconnect();
  process.exit(0);
}

let criadas = 0;
let atualizadas = 0;
for (const e of escolas) {
  const id = porChave.get(e.chave);
  await db.$transaction(async (tx) => {
    const antes = id ? (await carregarEscola(tx, id))!.doc : null;
    const escolaId = id ?? (await criar(tx, e));
    await aplicar(tx, escolaId, e);
    const depois = (await carregarEscola(tx, escolaId))!.doc;
    await auditar(tx, ATOR, "escola", escolaId, antes, depois);
  });
  if (id) atualizadas++;
  else criadas++;
}
console.log(`\nGravado: ${criadas} escolas novas, ${atualizadas} atualizadas.`);
const m = await rodarMotor(d, { ator: ATOR, manual: true });
console.log(`Motor: ${m.novas} tarefas novas, ${m.resolvidas} resolvidas, ${m.reabertas} reabertas.`);
await db.$disconnect();

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

async function criar(tx: Tx, e: EscolaImportada): Promise<string> {
  const r = await tx.escola.create({
    data: { nome: e.nome, origem: "planilha", fase: FASE.paraEnum(e.fase)!, faseDesde: dataBanco(hoje), adocaoOk: e.adocaoOk },
  });
  return r.id;
}

async function aplicar(tx: Tx, id: string, e: EscolaImportada) {
  await tx.escola.update({
    where: { id },
    data: {
      plano: e.plano,
      series: e.series,
      acv: e.acv,
      expansao: e.expansao,
      // a fase só é definida na criação (função criar); depois, quem muda a fase é o painel
    },
  });

  for (const etapa of e.etapas)
    await tx.etapaFeita.upsert({
      where: { escolaId_etapa: { escolaId: id, etapa } },
      create: { escolaId: id, etapa, feitaEm: dataBanco(hoje)!, feitaPor: "planilha" },
      update: {},
    });

  if (e.renovacao) {
    const dados = {
      status: STATUS_RENOVACAO.paraEnum(e.renovacao.status)!,
      vencimento: dataBanco(e.renovacao.vencimento),
      novoAcv: e.renovacao.novoAcv,
      acvAdicional: e.renovacao.acvAdicional,
    };
    const atual = await tx.renovacao.findFirst({ where: { escolaId: id }, orderBy: { criadaEm: "desc" } });
    if (atual) await tx.renovacao.update({ where: { id: atual.id }, data: dados });
    else await tx.renovacao.create({ data: { escolaId: id, ...dados } });
    if (e.renovacao.status === "Não renovado") {
      const s = await tx.saida.findUnique({ where: { escolaId: id } });
      const extra = e.saida ? { motivo: MOTIVO_SAIDA.paraEnum(e.saida.motivo), obs: e.saida.obs } : {};
      if (!s) await tx.saida.create({ data: { escolaId: id, em: dataBanco(hoje), ...extra } });
      else await tx.saida.update({ where: { escolaId: id }, data: { em: s.em ?? dataBanco(hoje), ...(s.motivo ? {} : extra) } });
    }
  }

  if (e.uso) {
    const v = { progresso: e.uso.progresso, esperado: e.uso.esperado, fonte: "importacao" as const };
    await tx.usoSemanal.upsert({
      where: { escolaId_semana: { escolaId: id, semana: dataBanco(segunda)! } },
      create: { escolaId: id, semana: dataBanco(segunda)!, ...v },
      update: v,
    });
  }

  // NPS sem data na planilha: registrado com a data da importação, só se a escola ainda não tem NPS
  if (e.nps != null && !(await tx.pesquisa.findFirst({ where: { escolaId: id, tipo: "NPS" } })))
    await tx.pesquisa.create({ data: { escolaId: id, tipo: "NPS", nota: Math.round(e.nps), data: dataBanco(hoje)! } });

  if (e.interacao) {
    const ja = await tx.interacao.findFirst({ where: { escolaId: id, resumo: { startsWith: PREFIXO_INTERACAO } } });
    const v = { data: dataBanco(e.interacao.data)!, tipo: "contato" as const, resumo: e.interacao.resumo };
    if (ja) await tx.interacao.update({ where: { id: ja.id }, data: v });
    else await tx.interacao.create({ data: { escolaId: id, ...v } });
  }
}
