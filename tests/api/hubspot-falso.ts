/** HubSpot simulado no nível HTTP: responde às rotas que o cliente usa e registra cada chamada. */
import { ROTAS_PERMITIDAS } from "../../src/integrations/hubspot.js";

export interface NegocioFalso {
  id: string;
  dealname: string;
  pipeline: string;
  dealstage: string;
  amount_in_home_currency?: string | null;
  closedate?: string | null;
  createdate: string;
  hubspot_owner_id?: string | null;
  hs_lastmodifieddate?: string;
  empresa?: string | null;
}

export class HubspotFalso {
  negocios = new Map<string, NegocioFalso>();
  donos = new Map<string, { id: string; email: string; firstName: string; lastName: string; archived?: boolean }>();
  chamadas: { metodo: string; caminho: string; corpo: any }[] = [];
  /** Respostas 429 a devolver antes de atender (teste de nova tentativa). */
  limitar = 0;

  negocio(n: NegocioFalso) {
    this.negocios.set(n.id, { hs_lastmodifieddate: "2026-12-01T10:00:00.000Z", ...n });
    return this;
  }
  dono(id: string, email: string, firstName: string, lastName: string, archived = false) {
    this.donos.set(id, { id, email, firstName, lastName, archived });
    return this;
  }

  private obj(n: NegocioFalso) {
    const { id, empresa: _e, ...p } = n;
    return { id, properties: p };
  }

  fetch: typeof fetch = async (url, init) => {
    const u = new URL(String(url));
    const metodo = init?.method ?? "GET";
    const corpo = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.chamadas.push({ metodo, caminho: u.pathname + u.search, corpo });
    const json = (status: number, b: unknown, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });
    if ((init?.headers as Record<string, string>)?.authorization !== "Bearer token-teste") return json(401, { message: "auth" });
    if (this.limitar > 0) {
      this.limitar--;
      return json(429, { message: "rate limit" }, { "retry-after": "1" });
    }

    if (metodo === "POST" && u.pathname === "/crm/v3/objects/deals/search") {
      const grupos = corpo.filterGroups as { filters: { propertyName: string; operator: string; value?: string; values?: string[] }[] }[];
      const passa = (n: NegocioFalso) =>
        grupos.some((g) =>
          g.filters.every((f) => {
            const v = (n as any)[f.propertyName];
            if (f.operator === "EQ") return v === f.value;
            if (f.operator === "IN") return f.values!.includes(v);
            if (f.operator === "GT") return new Date(v).getTime() > Number(f.value);
            return false;
          }),
        );
      const todos = [...this.negocios.values()].filter(passa);
      const ini = Number(corpo.after ?? 0);
      const lim = 2; // páginas pequenas para exercitar a paginação
      const pag = todos.slice(ini, ini + lim);
      return json(200, {
        total: todos.length,
        results: pag.map((n) => this.obj(n)),
        ...(ini + lim < todos.length ? { paging: { next: { after: String(ini + lim) } } } : {}),
      });
    }
    if (metodo === "POST" && u.pathname === "/crm/v3/objects/deals/batch/read") {
      const ids = (corpo.inputs as { id: string }[]).map((i) => i.id);
      return json(200, { results: ids.filter((id) => this.negocios.has(id)).map((id) => this.obj(this.negocios.get(id)!)) });
    }
    if (metodo === "POST" && u.pathname === "/crm/v4/associations/deals/companies/batch/read") {
      const ids = (corpo.inputs as { id: string }[]).map((i) => i.id);
      return json(200, {
        results: ids
          .filter((id) => this.negocios.get(id)?.empresa)
          .map((id) => ({ from: { id }, to: [{ toObjectId: Number(this.negocios.get(id)!.empresa), associationTypes: [{ category: "HUBSPOT_DEFINED", typeId: 5 }] }] })),
      });
    }
    const m = u.pathname.match(/^\/crm\/v3\/owners\/(\d+)$/);
    if (metodo === "GET" && m) {
      const o = this.donos.get(m[1]!);
      const arquivado = u.searchParams.get("archived") === "true";
      if (!o || !!o.archived !== arquivado) return json(404, { message: "not found" });
      return json(200, o);
    }
    return json(404, { message: `rota não simulada: ${metodo} ${u.pathname}` });
  };

  /** Toda chamada feita está na lista de leituras permitidas. */
  soLeituras() {
    return this.chamadas.every((c) => ROTAS_PERMITIDAS.some((r) => r.metodo === c.metodo && r.caminho.test(c.caminho.split("?")[0]!)));
  }
}
