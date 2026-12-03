import { lerConfig } from "./config.js";
import { criarDb } from "./db/client.js";
import { criarApp } from "./api/app.js";
import { iniciarFila, type Fila } from "./jobs/fila.js";
import { Eventos, type Deps } from "./servicos/base.js";
import { criarClienteHubspot } from "./integrations/hubspot.js";

const cfg = lerConfig();
const db = criarDb(cfg.DATABASE_URL);
let fila: Fila | null = null;
const deps: Deps = {
  db,
  cfg,
  eventos: new Eventos(),
  agora: () => new Date(),
  agendarMotor: (id) => fila?.agendar(id),
  hubspot: cfg.HUBSPOT_TOKEN ? criarClienteHubspot({ token: cfg.HUBSPOT_TOKEN, base: cfg.HUBSPOT_API_URL }) : null,
  agendarHubspot: (ids) => fila?.agendarHubspot(ids),
};
if (!deps.hubspot) console.warn("HUBSPOT_TOKEN não definido: a integração com o HubSpot fica desligada.");
// motor (06:00 e gatilho por escrita) e HubSpot (reconciliação de 30 min e webhook), pela fila do pg-boss
fila = await iniciarFila(() => deps, cfg.DATABASE_URL, { atrasoSegundos: cfg.MOTOR_ATRASO_MS / 1000 });

const app = await criarApp(deps, { logger: true });
await app.listen({ port: cfg.PORT, host: "0.0.0.0" });

async function desligar() {
  await app.close();
  await fila?.parar();
  await db.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", desligar);
process.on("SIGINT", desligar);
