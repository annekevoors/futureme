import "dotenv/config";
import type { FastifyInstance } from "fastify";
import { lerConfig } from "../../src/config.js";
import { criarDb, type Db } from "../../src/db/client.js";
import { criarApp } from "../../src/api/app.js";
import { Eventos, type Deps, type Evento } from "../../src/servicos/base.js";
import { criarAgendador } from "../../src/servicos/motor.js";

export const TEM_BANCO = !!process.env.TEST_DATABASE_URL;

/** 03/12/2026, 09:00 em São Paulo. */
export const AGORA = new Date("2026-12-03T12:00:00Z");

const TABELAS = [
  "auditoria", "tarefa", "execucao_motor", "health_historico", "solicitacao_ambiente", "interacao", "saida", "renovacao",
  "pesquisa", "uso_semanal", "pausa_letiva", "calendario", "pessoa", "etapa_implantacao", "escola_hubspot", "escola",
  "usuario", "config", "feriado", "sincronizacao_hubspot",
];

export interface Ambiente {
  app: FastifyInstance;
  db: Db;
  deps: Deps;
  eventos: Evento[];
  /** Roda o motor pendente (gatilho por escrita) e espera terminar. */
  motor: () => Promise<void>;
  /** Faz login pelo /auth/dev e devolve o cookie. */
  entrar: (email: string, nome?: string) => Promise<string>;
  req: (cookie: string, method: string, url: string, body?: unknown) => Promise<{ status: number; json: any }>;
  fechar: () => Promise<void>;
}

export async function criarAmbiente(env: Record<string, string> = {}): Promise<Ambiente> {
  const cfg = lerConfig({ ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL!, NODE_ENV: "test", AUTH_DEV: "1", ADMIN_EMAILS: "", ...env });
  const db = criarDb(cfg.DATABASE_URL);
  await db.$executeRawUnsafe(`TRUNCATE ${TABELAS.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  const eventos: Evento[] = [];
  const bus = new Eventos();
  bus.on("evento", (e: Evento) => eventos.push(e));
  let deps: Deps;
  const ag = criarAgendador(() => deps, 60_000);
  deps = { db, cfg, eventos: bus, agora: () => AGORA, agendarMotor: ag.agendar };
  const app = await criarApp(deps);

  const entrar = async (email: string, nome?: string) => {
    const r = await app.inject({ method: "GET", url: `/auth/dev?email=${encodeURIComponent(email)}${nome ? `&nome=${encodeURIComponent(nome)}` : ""}` });
    const c = r.cookies.find((x) => x.name === "painel_sessao");
    if (!c) throw new Error(`login falhou: ${r.statusCode} ${r.body}`);
    return `painel_sessao=${c.value}`;
  };
  const req = async (cookie: string, method: string, url: string, body?: unknown) => {
    const r = await app.inject({ method: method as never, url, headers: cookie ? { cookie } : {}, payload: body as never });
    return { status: r.statusCode, json: r.body ? JSON.parse(r.body) : null };
  };
  return {
    app, db, deps, eventos, entrar, req,
    motor: () => ag.esvaziar(),
    fechar: async () => { await ag.esvaziar(); await app.close(); await db.$disconnect(); },
  };
}
