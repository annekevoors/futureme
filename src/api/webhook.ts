/**
 * Webhook do HubSpot (seção 7.3): POST /webhooks/hubspot, público, mas só aceita chamadas com a
 * assinatura `X-HubSpot-Signature-v3` válida. Responde 200 rápido e põe os negócios na fila.
 *
 * Assinatura v3: base64(HMAC-SHA256(client secret, método + URI + corpo + timestamp)), com o
 * timestamp de no máximo 5 minutos atrás. https://developers.hubspot.com/docs/api/webhooks/validating-requests
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../servicos/base.js";
import { sincronizarHubspot } from "../servicos/hubspot.js";

export const JANELA_ASSINATURA_MS = 5 * 60_000;

/** O HubSpot assina a URI com estes caracteres decodificados. */
const DECODIFICAR: Record<string, string> = {
  "%3A": ":",
  "%2F": "/",
  "%3F": "?",
  "%40": "@",
  "%21": "!",
  "%24": "$",
  "%27": "'",
  "%28": "(",
  "%29": ")",
  "%2A": "*",
  "%2C": ",",
  "%3B": ";",
};
export const uriAssinada = (uri: string) =>
  uri.replace(/%(3A|2F|3F|40|21|24|27|28|29|2A|2C|3B)/gi, (m) => DECODIFICAR[m.toUpperCase()] ?? m);

export function assinarV3(segredo: string, metodo: string, uri: string, corpo: string, timestamp: string): string {
  return createHmac("sha256", segredo)
    .update(`${metodo}${uriAssinada(uri)}${corpo}${timestamp}`, "utf8")
    .digest("base64");
}

export function assinaturaV3Valida(op: {
  segredo: string | undefined;
  metodo: string;
  uri: string;
  corpo: string;
  timestamp: string | undefined;
  assinatura: string | undefined;
  agora: Date;
}): boolean {
  if (!op.segredo || !op.timestamp || !op.assinatura) return false;
  const ts = Number(op.timestamp);
  if (!Number.isFinite(ts) || Math.abs(op.agora.getTime() - ts) > JANELA_ASSINATURA_MS) return false;
  const esperada = Buffer.from(assinarV3(op.segredo, op.metodo, op.uri, op.corpo, op.timestamp));
  const recebida = Buffer.from(op.assinatura);
  return esperada.length === recebida.length && timingSafeEqual(esperada, recebida);
}

interface EventoHubspot {
  objectId?: number | string;
  subscriptionType?: string;
}

/** Ids dos negócios citados nos eventos (deal.creation, deal.propertyChange…). */
export const negociosDosEventos = (eventos: unknown): string[] =>
  Array.isArray(eventos)
    ? [
        ...new Set(
          (eventos as EventoHubspot[])
            .filter((e) => e?.subscriptionType?.startsWith("deal.") && e.objectId != null)
            .map((e) => String(e.objectId)),
        ),
      ]
    : [];

export async function rotasWebhook(app: FastifyInstance, d: Deps) {
  // escopo próprio: aqui o corpo JSON é lido como texto, porque a assinatura é sobre o corpo exato
  await app.register(async (r) => {
    r.removeContentTypeParser("application/json");
    r.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => done(null, body));

    r.post("/webhooks/hubspot", async (req, reply) => {
      const corpo = typeof req.body === "string" ? req.body : "";
      const ok = assinaturaV3Valida({
        segredo: d.cfg.HUBSPOT_CLIENT_SECRET,
        metodo: "POST",
        uri: d.cfg.APP_URL.replace(/\/+$/, "") + req.url,
        corpo,
        timestamp: req.headers["x-hubspot-request-timestamp"] as string | undefined,
        assinatura: req.headers["x-hubspot-signature-v3"] as string | undefined,
        agora: d.agora(),
      });
      if (!ok) return reply.code(401).send({ erro: "Assinatura do HubSpot inválida." });
      let eventos: unknown;
      try {
        eventos = JSON.parse(corpo);
      } catch {
        return reply.code(400).send({ erro: "Corpo inválido." });
      }
      const ids = negociosDosEventos(eventos);
      if (ids.length) {
        if (d.agendarHubspot) d.agendarHubspot(ids);
        else void sincronizarHubspot(d, { tipo: "webhook", por: "webhook", dealIds: ids }).catch((e) => req.log.error(e));
      }
      return { recebidos: ids.length };
    });
  });
}
