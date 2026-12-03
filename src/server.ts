import { lerConfig } from "./config.js";
import { criarDb } from "./db/client.js";
import { criarApp } from "./api/app.js";
import { Eventos, type Deps } from "./servicos/base.js";
import { criarAgendador } from "./servicos/motor.js";

const cfg = lerConfig();
const db = criarDb(cfg.DATABASE_URL);
let deps: Deps;
const agendador = criarAgendador(() => deps, cfg.MOTOR_ATRASO_MS);
deps = { db, cfg, eventos: new Eventos(), agora: () => new Date(), agendarMotor: agendador.agendar };

const app = await criarApp(deps, { logger: true });
await app.listen({ port: cfg.PORT, host: "0.0.0.0" });

async function desligar() {
  await app.close();
  await agendador.esvaziar();
  await db.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", desligar);
process.on("SIGINT", desligar);
