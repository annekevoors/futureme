/**
 * Sincronização com o HubSpot pela linha de comando (só leitura do HubSpot).
 *
 *   npm run sync:hubspot -- --full   carga completa (todos os negócios)
 *   npm run sync:hubspot             incremental (modificados desde a última leitura)
 *
 * Depois roda o motor para todas as escolas, para as tarefas aparecerem já na primeira abertura.
 */
import { lerConfig } from "../src/config.js";
import { criarDb } from "../src/db/client.js";
import { criarClienteHubspot } from "../src/integrations/hubspot.js";
import { Eventos, type Deps } from "../src/servicos/base.js";
import { sincronizarHubspot } from "../src/servicos/hubspot.js";
import { rodarMotor } from "../src/servicos/motor.js";

const cfg = lerConfig();
if (!cfg.HUBSPOT_TOKEN) {
  console.error("Defina HUBSPOT_TOKEN (Private App do HubSpot, só com escopos de leitura).");
  process.exit(1);
}
const db = criarDb(cfg.DATABASE_URL);
const d: Deps = {
  db,
  cfg,
  eventos: new Eventos(),
  agora: () => new Date(),
  agendarMotor: () => undefined, // o motor roda uma vez no fim, para todas
  hubspot: criarClienteHubspot({ token: cfg.HUBSPOT_TOKEN, base: cfg.HUBSPOT_API_URL }),
};

const completa = process.argv.includes("--full");
try {
  const r = await sincronizarHubspot(d, { tipo: completa ? "completa" : "incremental", por: "cli" });
  console.log(
    `HubSpot (${r.tipo}): ${r.lidos} negócios lidos, ${r.novas} escolas novas, ${r.atualizadas} atualizadas${r.ignorados ? `, ${r.ignorados} ignorados (escolas excluídas)` : ""}.`,
  );
  const m = await rodarMotor(d, { ator: { id: null, nome: "cli", papel: "sistema" }, manual: true });
  console.log(`Motor: ${m.novas} tarefas novas, ${m.resolvidas} resolvidas, ${m.reabertas} reabertas.`);
} catch (e) {
  console.error("Falhou:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
