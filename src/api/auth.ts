/**
 * Login (decisão D1): Google OAuth restrito ao domínio da empresa, com sessão num cookie
 * assinado. Em desenvolvimento, AUTH_DEV=1 libera /auth/dev?email=… para entrar sem Google.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { fastifyOauth2 as oauth2, type OAuth2Namespace } from "@fastify/oauth2";
import { ErroApi, type Ator, type Deps } from "../servicos/base.js";
import { entrarComGoogle, provisionar } from "../servicos/usuarios.js";

export const COOKIE = "painel_sessao";
const DURACAO_MS = 30 * 24 * 3600 * 1000;

declare module "fastify" {
  interface FastifyInstance {
    googleOAuth2?: OAuth2Namespace;
  }
  interface FastifyRequest {
    ator: Ator | null;
  }
}

export function gravarSessao(reply: FastifyReply, d: Deps, usuarioId: string) {
  const exp = d.agora().getTime() + DURACAO_MS;
  reply.setCookie(COOKIE, `${usuarioId}.${exp}`, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: d.cfg.NODE_ENV === "production",
    signed: true,
    maxAge: DURACAO_MS / 1000,
  });
}

/** Lê o cookie assinado e carrega o usuário (precisa estar ativo). */
export async function lerSessao(req: FastifyRequest, d: Deps): Promise<Ator | null> {
  const bruto = req.cookies[COOKIE];
  if (!bruto) return null;
  const r = req.unsignCookie(bruto);
  if (!r.valid || !r.value) return null;
  const [id, exp] = r.value.split(".");
  if (!id || !exp || Number(exp) < d.agora().getTime()) return null;
  const u = await d.db.usuario.findUnique({ where: { id } }).catch(() => null);
  if (!u || !u.ativo) return null;
  return { id: u.id, nome: u.nome, papel: u.papel };
}

export async function rotasAuth(app: FastifyInstance, d: Deps) {
  const { cfg } = d;

  if (cfg.GOOGLE_CLIENT_ID && cfg.GOOGLE_CLIENT_SECRET) {
    await app.register(oauth2, {
      name: "googleOAuth2",
      scope: ["openid", "email", "profile"],
      credentials: {
        client: { id: cfg.GOOGLE_CLIENT_ID, secret: cfg.GOOGLE_CLIENT_SECRET },
        auth: oauth2.GOOGLE_CONFIGURATION,
      },
      startRedirectPath: "/auth/google",
      callbackUri: `${cfg.APP_URL.replace(/\/$/, "")}/auth/google/callback`,
      // mostra só contas do domínio no seletor do Google (a validação de verdade é no retorno)
      callbackUriParams: { hd: cfg.ALLOWED_DOMAIN, prompt: "select_account" },
      cookie: { secure: cfg.NODE_ENV === "production", sameSite: "lax" },
    });

    app.get("/auth/google/callback", async (req, reply) => {
      try {
        const { token } = await app.googleOAuth2!.getAccessTokenFromAuthorizationCodeFlow(req);
        const res = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${token.access_token}` },
        });
        if (!res.ok) throw new ErroApi(502, "Não foi possível ler o perfil do Google.");
        const u = await entrarComGoogle(d, (await res.json()) as never);
        gravarSessao(reply, d, u.id);
        return reply.redirect("/");
      } catch (e) {
        const msg = e instanceof ErroApi ? e.message : "Não foi possível entrar com o Google.";
        req.log.warn({ err: e }, "login google");
        return reply.code(e instanceof ErroApi ? e.status : 500).type("text/html").send(paginaErro(msg));
      }
    });
  }

  if (cfg.AUTH_DEV === "1" && cfg.NODE_ENV !== "production") {
    app.get<{ Querystring: { email?: string; nome?: string } }>("/auth/dev", async (req, reply) => {
      const email = (req.query.email || `dev@${cfg.ALLOWED_DOMAIN}`).toLowerCase();
      const u = await provisionar(d, email, req.query.nome || email.split("@")[0]!);
      gravarSessao(reply, d, u.id);
      return reply.redirect("/");
    });
  }

  app.post("/auth/sair", async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });
}

/** Caminho de login disponível neste ambiente (o front end mostra o botão). */
export const caminhoLogin = (d: Deps) =>
  d.cfg.GOOGLE_CLIENT_ID ? "/auth/google" : d.cfg.AUTH_DEV === "1" && d.cfg.NODE_ENV !== "production" ? "/auth/dev" : null;

const paginaErro = (msg: string) =>
  `<!doctype html><meta charset="utf-8"><title>Painel CS 2027</title><body style="font:16px system-ui;padding:40px;max-width:560px;margin:auto"><h1>Não foi possível entrar</h1><p>${msg.replace(/[<>&]/g, "")}</p><p><a href="/auth/google">Tentar de novo</a></p></body>`;
