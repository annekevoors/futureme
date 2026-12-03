/**
 * Cliente da API do HubSpot, **só leitura** (restrição de 03/12/2026: nada pode ser enviado nem
 * gravado no HubSpot). Toda chamada passa por `ROTAS_PERMITIDAS`; qualquer outra rota é recusada
 * aqui mesmo, antes de sair do servidor. As buscas usam POST, mas não alteram nada no HubSpot.
 *
 * O token vem de HUBSPOT_TOKEN (Private App com escopos de leitura). Nunca colocar o token no código.
 */
import { HS_ASSINADO, HS_PIPELINE_CS, type NegocioHs } from "../domain/index.js";

export const API_HUBSPOT = "https://api.hubapi.com";

/** Únicas chamadas que o painel faz ao HubSpot. */
export const ROTAS_PERMITIDAS: { metodo: "GET" | "POST"; caminho: RegExp }[] = [
  { metodo: "POST", caminho: /^\/crm\/v3\/objects\/deals\/search$/ },
  { metodo: "POST", caminho: /^\/crm\/v3\/objects\/deals\/batch\/read$/ },
  { metodo: "POST", caminho: /^\/crm\/v4\/associations\/deals\/companies\/batch\/read$/ },
  { metodo: "GET", caminho: /^\/crm\/v3\/owners\/\d+$/ },
];

export const PROPRIEDADES = [
  "dealname",
  "amount_in_home_currency",
  "closedate",
  "createdate",
  "hubspot_owner_id",
  "dealstage",
  "pipeline",
  "hs_lastmodifieddate",
] as const;

export interface Dono {
  id: string;
  nome: string | null;
  email: string | null;
}

export interface ClienteHubspot {
  /** Negócios do pipeline de CS ou com contrato assinado; com `desde`, só os modificados depois. */
  buscarNegocios(op?: { desde?: Date | null }): Promise<NegocioHs[]>;
  /** Lê negócios pelo id (webhook). Ids inexistentes são ignorados. */
  lerNegocios(ids: string[]): Promise<NegocioHs[]>;
  /** Donos (owners) pelo id; ids desconhecidos ficam de fora. */
  donos(ids: string[]): Promise<Map<string, Dono>>;
}

export class ErroHubspot extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface OpcoesCliente {
  token: string;
  base?: string;
  fetch?: typeof fetch;
  /** Espera entre tentativas (injetável nos testes). */
  esperar?: (ms: number) => Promise<void>;
  tentativas?: number;
}

type Props = Partial<Record<(typeof PROPRIEDADES)[number], string | null>>;
interface ObjetoHs {
  id: string;
  properties: Props;
}

const numero = (v: string | null | undefined) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function paraNegocio(o: ObjetoHs, empresaId: string | null = null): NegocioHs {
  const p = o.properties ?? {};
  return {
    id: String(o.id),
    nome: p.dealname ?? null,
    valor: numero(p.amount_in_home_currency),
    fechamento: p.closedate ?? null,
    criacao: p.createdate ?? null,
    donoId: p.hubspot_owner_id ? String(p.hubspot_owner_id) : null,
    etapa: p.dealstage ? String(p.dealstage) : null,
    pipeline: p.pipeline ? String(p.pipeline) : null,
    modificado: p.hs_lastmodifieddate ?? null,
    empresaId,
  };
}

const blocos = <T>(l: T[], n: number) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n));

export function criarClienteHubspot(op: OpcoesCliente): ClienteHubspot {
  const base = op.base ?? API_HUBSPOT;
  const f = op.fetch ?? fetch;
  const esperar = op.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const tentativas = op.tentativas ?? 5;

  async function chamar<T>(metodo: "GET" | "POST", caminho: string, corpo?: unknown): Promise<T> {
    const rota = caminho.split("?")[0]!;
    if (!ROTAS_PERMITIDAS.some((r) => r.metodo === metodo && r.caminho.test(rota)))
      throw new ErroHubspot(0, `Chamada ao HubSpot não permitida (o painel só lê): ${metodo} ${rota}`);
    for (let i = 1; ; i++) {
      const r = await f(base + caminho, {
        method: metodo,
        headers: { authorization: `Bearer ${op.token}`, "content-type": "application/json", accept: "application/json" },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      if (r.ok) return (await r.json()) as T;
      // limite de requisições ou instabilidade: espera e tenta de novo
      if ((r.status === 429 || r.status >= 500) && i < tentativas) {
        const ra = Number(r.headers.get("retry-after"));
        await esperar(ra > 0 ? ra * 1000 : 500 * 2 ** i);
        continue;
      }
      let msg = `${r.status}`;
      try {
        const j = (await r.json()) as { message?: string };
        if (j.message) msg += ` ${j.message}`;
      } catch {
        /* corpo sem JSON */
      }
      if (r.status === 401) throw new ErroHubspot(401, "O HubSpot recusou o token (HUBSPOT_TOKEN inválido ou expirado).");
      if (r.status === 403) throw new ErroHubspot(403, `O token do HubSpot não tem permissão para esta leitura: ${msg}`);
      if (r.status === 404) throw new ErroHubspot(404, msg);
      throw new ErroHubspot(r.status, `Erro do HubSpot: ${msg}`);
    }
  }

  /** Empresa associada a cada negócio (a principal, typeId 5, quando houver). */
  async function empresas(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const b of blocos(ids, 100)) {
      const r = await chamar<{
        results?: { from: { id: string }; to?: { toObjectId: string | number; associationTypes?: { typeId: number }[] }[] }[];
      }>("POST", "/crm/v4/associations/deals/companies/batch/read", { inputs: b.map((id) => ({ id })) });
      for (const x of r.results ?? []) {
        const to = x.to ?? [];
        const principal = to.find((t) => t.associationTypes?.some((a) => a.typeId === 5)) ?? to[0];
        if (principal) out.set(String(x.from.id), String(principal.toObjectId));
      }
    }
    return out;
  }

  const comEmpresas = async (objs: ObjetoHs[]) => {
    const emp = await empresas(objs.map((o) => String(o.id)));
    return objs.map((o) => paraNegocio(o, emp.get(String(o.id)) ?? null));
  };

  return {
    async buscarNegocios({ desde } = {}) {
      const extra = desde ? [{ propertyName: "hs_lastmodifieddate", operator: "GT", value: String(desde.getTime()) }] : [];
      const filterGroups = [
        { filters: [{ propertyName: "pipeline", operator: "EQ", value: HS_PIPELINE_CS }, ...extra] },
        { filters: [{ propertyName: "dealstage", operator: "IN", values: [...HS_ASSINADO] }, ...extra] },
      ];
      const objs: ObjetoHs[] = [];
      let after: string | undefined;
      // a busca do HubSpot devolve no máximo 10.000 resultados; com 200 por página, 50 páginas
      for (let pagina = 0; pagina < 50; pagina++) {
        const r = await chamar<{ results: ObjetoHs[]; paging?: { next?: { after: string } } }>("POST", "/crm/v3/objects/deals/search", {
          filterGroups,
          properties: PROPRIEDADES,
          sorts: [{ propertyName: "hs_lastmodifieddate", direction: "ASCENDING" }],
          limit: 200,
          ...(after ? { after } : {}),
        });
        objs.push(...r.results);
        after = r.paging?.next?.after;
        if (!after) break;
      }
      return comEmpresas(objs);
    },

    async lerNegocios(ids) {
      const objs: ObjetoHs[] = [];
      for (const b of blocos([...new Set(ids)], 100)) {
        const r = await chamar<{ results: ObjetoHs[] }>("POST", "/crm/v3/objects/deals/batch/read", {
          properties: PROPRIEDADES,
          inputs: b.map((id) => ({ id })),
        });
        objs.push(...r.results);
      }
      return comEmpresas(objs);
    },

    async donos(ids) {
      const out = new Map<string, Dono>();
      for (const id of new Set(ids)) {
        if (!/^\d+$/.test(id)) continue;
        // donos desativados no HubSpot só aparecem com archived=true
        for (const archived of [false, true]) {
          try {
            const o = await chamar<{ id: string; email?: string; firstName?: string; lastName?: string }>(
              "GET",
              `/crm/v3/owners/${id}?idProperty=id&archived=${archived}`,
            );
            const nome = [o.firstName, o.lastName].filter(Boolean).join(" ").trim();
            out.set(id, { id, nome: nome || o.email || null, email: o.email?.toLowerCase() ?? null });
            break;
          } catch (e) {
            if (!(e instanceof ErroHubspot && e.status === 404)) throw e;
          }
        }
      }
      return out;
    },
  };
}

