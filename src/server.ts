import { lerConfig } from "./config.js";
import { criarDb } from "./db/client.js";
import { criarApp } from "./api/app.js";
import { iniciarFila, type Fila } from "./jobs/fila.js";
import { Eventos, type Deps } from "./servicos/base.js";

const cfg = lerConfig();
const db = criarDb(cfg.DATABASE_URL);
let fila: Fila | null = null;
const deps: Deps = { db, cfg, eventos: new Eventos(), agora: () => new Date(), agendarMotor: (id) => fila?.agendar(id) };
// motor: rotina diária às 06:00 (São Paulo) e gatilho depois das gravações, pela fila do pg-boss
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
