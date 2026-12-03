import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import fstatic from "@fastify/static";
import { ZodError } from "zod";
import { ErroApi, type Deps } from "../servicos/base.js";
import { caminhoLogin, lerSessao, rotasAuth } from "./auth.js";
import { rotasApi } from "./rotas.js";
import { rotasWebhook } from "./webhook.js";
import { ErroHubspot } from "../integrations/hubspot.js";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "web");

export async function criarApp(d: Deps, op: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: op.logger ?? false, trustProxy: true });
  await app.register(cookie, { secret: d.cfg.SESSION_SECRET });

  app.decorateRequest("ator", null);
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    req.ator = await lerSessao(req, d);
    if (!req.ator) return reply.code(401).send({ erro: "Entre para usar o painel.", login: caminhoLogin(d) });
    if (req.method !== "GET" && req.ator.papel === "leitura") return reply.code(403).send({ erro: "Seu acesso é só de leitura." });
  });

  // ids de registro são UUID: qualquer outra coisa é "não encontrado" (rotinas usam ids de texto)
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  app.addHook("preValidation", async (req, reply) => {
    if (req.url.startsWith("/api/rotinas/")) return;
    const p = req.params as Record<string, string> | undefined;
    for (const k of ["id", "pid"]) if (p?.[k] !== undefined && !UUID.test(p[k]!)) return reply.code(404).send({ erro: "Registro não encontrado." });
  });

  app.setErrorHandler((e, req, reply) => {
    if (e instanceof ErroApi) return reply.code(e.status).send({ erro: e.message });
    if (e instanceof ErroHubspot) {
      req.log.warn(e);
      return reply.code(502).send({ erro: e.message });
    }
    if (e instanceof ZodError)
      return reply.code(400).send({ erro: "Dados inválidos.", detalhes: e.issues.map((i) => `${i.path.join(".") || "corpo"}: ${i.message}`) });
    const err = e as { code?: string; statusCode?: number; message?: string };
    if (err.code === "P2025") return reply.code(404).send({ erro: "Registro não encontrado." });
    if (err.code === "P2023" || err.code === "22P02") return reply.code(404).send({ erro: "Registro não encontrado." });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ erro: err.message });
    req.log.error(e);
    return reply.code(500).send({ erro: "Erro interno." });
  });

  await rotasAuth(app, d);
  await rotasApi(app, d);
  await rotasWebhook(app, d);

  // front end: o HTML do painel e o domínio empacotado (npm run build:web)
  if (existsSync(WEB)) {
    await app.register(fstatic, { root: WEB, serve: false });
    app.get("/", (_req, reply) => reply.type("text/html").sendFile("painel-frontend.html"));
    app.get("/dominio.js", (_req, reply) => reply.type("text/javascript").sendFile("gerado/dominio.js"));
  }
  return app;
}
