import "dotenv/config";
import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1),
  /** URL pública do painel, usada no retorno do login do Google. */
  APP_URL: z.string().default("http://localhost:3000"),
  /** Segredo para assinar o cookie de sessão (32+ caracteres em produção). */
  SESSION_SECRET: z.string().min(16).default("desenvolvimento-troque-este-segredo"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Domínio do Google Workspace aceito no login (decisão D1). */
  ALLOWED_DOMAIN: z.string().default("futureme.tech"),
  /** E-mails que entram como admin no primeiro login, separados por vírgula. */
  ADMIN_EMAILS: z.string().default(""),
  /** Liga /auth/dev?email=… para entrar sem Google. Nunca vale em produção. */
  AUTH_DEV: z.enum(["0", "1"]).default("0"),
  /** Atraso do motor depois de uma escrita, em ms. */
  MOTOR_ATRASO_MS: z.coerce.number().default(3000),
  /** Token do Private App do HubSpot, só com escopos de leitura. Sem ele, a integração fica desligada. */
  HUBSPOT_TOKEN: z.string().optional(),
  /** Client secret do app do HubSpot, para validar a assinatura v3 do webhook. Sem ele, o webhook recusa tudo. */
  HUBSPOT_CLIENT_SECRET: z.string().optional(),
  /** Base da API do HubSpot (troca só em testes). */
  HUBSPOT_API_URL: z.string().default("https://api.hubapi.com"),
});

export type Config = z.infer<typeof Env>;

export function lerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const c = Env.parse(env);
  if (c.NODE_ENV === "production") {
    if (c.AUTH_DEV === "1") throw new Error("AUTH_DEV não pode ser usado em produção.");
    if (c.SESSION_SECRET.length < 32 || c.SESSION_SECRET.startsWith("desenvolvimento"))
      throw new Error("Defina SESSION_SECRET com pelo menos 32 caracteres em produção.");
    if (!c.GOOGLE_CLIENT_ID || !c.GOOGLE_CLIENT_SECRET) throw new Error("Defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET em produção.");
  }
  return c;
}

export const adminEmails = (c: Config) =>
  new Set(
    c.ADMIN_EMAILS.split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
