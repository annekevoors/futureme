import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { criarClienteHubspot } from "../../src/integrations/hubspot.js";
import { assinarV3 } from "../../src/api/webhook.js";
import { sincronizarHubspot } from "../../src/servicos/hubspot.js";
import { AGORA, criarAmbiente, TEM_BANCO, type Ambiente } from "./ambiente.js";
import { HubspotFalso } from "./hubspot-falso.js";

const COMERCIAL = "28258223";
const CS = "46696500";
const SEGREDO = "segredo-do-app";

function cenario() {
  return new HubspotFalso()
    .dono("801", "carla@futureme.tech", "Carla", "Souza")
    .dono("901", "bruno@futureme.tech", "Bruno", "Lima")
    .dono("902", "antigo@futureme.tech", "Vendedor", "Antigo", true)
    .negocio({ id: "100", dealname: "[CRESCER 2026] Colégio Horizonte, 2027", pipeline: COMERCIAL, dealstage: "168964269", amount_in_home_currency: "48000.4", closedate: "2026-11-25T18:00:00.000Z", createdate: "2026-11-20T12:00:00.000Z", hubspot_owner_id: "901", empresa: "7001" })
    .negocio({ id: "200", dealname: "Colégio Horizonte - CS", pipeline: CS, dealstage: "103948303", createdate: "2026-11-26T12:00:00.000Z", hubspot_owner_id: "801", empresa: "7001" })
    .negocio({ id: "300", dealname: "Escola Base Antiga", pipeline: CS, dealstage: "96399428", closedate: "2025-02-20T12:00:00.000Z", createdate: "2025-03-01T12:00:00.000Z", hubspot_owner_id: "801" })
    .negocio({ id: "400", dealname: "Tableau, Taubaté", pipeline: CS, dealstage: "103948305", createdate: "2025-05-01T12:00:00.000Z", hubspot_owner_id: "801" })
    .negocio({ id: "401", dealname: "Tableau, Sorocaba", pipeline: CS, dealstage: "103948305", createdate: "2026-11-28T12:00:00.000Z", hubspot_owner_id: "801" })
    .negocio({ id: "500", dealname: "Escola Saída", pipeline: CS, dealstage: "1219677090", createdate: "2025-01-10T12:00:00.000Z", hs_lastmodifieddate: "2026-11-30T10:00:00.000Z" })
    .negocio({ id: "600", dealname: "Negociação em aberto", pipeline: COMERCIAL, dealstage: "999", createdate: "2026-11-01T12:00:00.000Z" })
    .negocio({ id: "700", dealname: "Rede Grande", pipeline: "55555", dealstage: "168899661", amount_in_home_currency: "120000", closedate: "2026-11-30T12:00:00.000Z", createdate: "2026-11-02T12:00:00.000Z", hubspot_owner_id: "902" });
}

describe.skipIf(!TEM_BANCO)("HubSpot (etapa 4)", () => {
  let A: Ambiente;
  let cs: string;
  let hs: HubspotFalso;

  beforeEach(async () => {
    A = await criarAmbiente({ HUBSPOT_CLIENT_SECRET: SEGREDO, APP_URL: "https://painel.futureme.tech" });
    cs = await A.entrar("ana@futureme.tech", "Ana");
    hs = cenario();
    A.deps.hubspot = criarClienteHubspot({ token: "token-teste", fetch: hs.fetch, esperar: async () => undefined });
  });
  afterEach(() => A.fechar());

  const escolas = async () => (await A.req(cs, "GET", "/api/escolas")).json as any[];
  const porNome = async (nome: string) => (await escolas()).find((e) => e.nome === nome);

  it("carga completa: cada escola uma vez, sem duplicata, só com leituras no HubSpot", async () => {
    const r = await A.req(cs, "POST", "/api/hubspot/sync");
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ tipo: "completa", lidos: 7, novas: 6, atualizadas: 0 });
    const es = await escolas();
    expect(es.map((e) => e.nome).sort()).toEqual(["Colégio Horizonte", "Escola Base Antiga", "Escola Saída", "Rede Grande", "Tableau, Sorocaba", "Tableau, Taubaté"]);
    expect(hs.soLeituras()).toBe(true);
    // paginação: 7 negócios em páginas de 2
    expect(hs.chamadas.filter((c) => c.caminho.startsWith("/crm/v3/objects/deals/search"))).toHaveLength(4);
  });

  it("negócio comercial e de CS viram uma escola só; o dono do comercial é vendedor, o do CS é o CS", async () => {
    await A.req(cs, "POST", "/api/hubspot/sync");
    const h = await porNome("Colégio Horizonte");
    expect(h).toMatchObject({
      origem: "hubspot",
      fase: "Implantação",
      acv: 48000,
      dataAssinatura: "2026-11-25",
      cs: "Carla Souza",
      vendedor: "Bruno Lima",
      impl: { passagem: "2026-11-26" },
    });
    expect(h.hubspot).toMatchObject({ dealId: "200", ids: expect.arrayContaining(["100", "200"]) });
    // a Carla virou usuária (papel cs) ligada ao owner; o Bruno, dono do comercial, não
    const u = await A.db.usuario.findMany({ orderBy: { email: "asc" } });
    expect(u.map((x) => [x.email, x.hubspotOwnerId, x.papel])).toEqual([
      ["ana@futureme.tech", null, "admin"],
      ["carla@futureme.tech", "801", "cs"],
    ]);
    // dono desativado no HubSpot ainda dá nome ao vendedor
    expect((await porNome("Rede Grande")).vendedor).toBe("Vendedor Antigo");
  });

  it("escolas da base entram em Acompanhamento com as etapas marcadas; Não renovado preenche saida.em", async () => {
    await A.req(cs, "POST", "/api/hubspot/sync");
    const b = await porNome("Escola Base Antiga");
    expect(b).toMatchObject({ fase: "Acompanhamento", faseDesde: "2026-12-03", adocaoOk: true, dataAssinatura: "2025-02-20" });
    expect(b.impl).toMatchObject({ passagem: "2025-03-01", ambSol: "2025-02-20", primeiraAula: "2025-02-20" });
    expect(b.health.criticos).toEqual([]);
    expect((await porNome("Tableau, Taubaté")).fase).toBe("Acompanhamento"); // Embarque, mas criado há mais de 120 dias
    expect((await porNome("Tableau, Sorocaba")).fase).toBe("Implantação");
    const s = await porNome("Escola Saída");
    expect(s).toMatchObject({ fase: "Conclusão e renovação", renovacao: { status: "Não renovado" }, saida: { em: "2026-11-30" } });
  });

  it("é idempotente e não reescreve o que o painel corrigiu; o CS continua vindo do HubSpot", async () => {
    await A.req(cs, "POST", "/api/hubspot/sync");
    const auditoria = await A.db.auditoria.count();
    const r2 = await A.req(cs, "POST", "/api/hubspot/sync");
    expect(r2.json).toMatchObject({ novas: 0, atualizadas: 0 });
    expect(await A.db.auditoria.count()).toBe(auditoria);
    expect(await A.db.escola.count()).toBe(6);

    const h = await porNome("Colégio Horizonte");
    await A.req(cs, "PATCH", `/api/escolas/${h.id}`, { nome: "Colégio Horizonte (Centro)", acv: 45000 });
    hs.dono("802", "davi@futureme.tech", "Davi", "Rocha");
    hs.negocios.get("200")!.hubspot_owner_id = "802";
    hs.negocios.get("100")!.amount_in_home_currency = "99999";
    const r3 = await A.req(cs, "POST", "/api/hubspot/sync");
    expect(r3.json).toMatchObject({ novas: 0, atualizadas: 1 });
    expect(await A.req(cs, "GET", `/api/escolas/${h.id}`).then((x) => x.json)).toMatchObject({
      nome: "Colégio Horizonte (Centro)",
      acv: 45000,
      cs: "Davi Rocha",
    });
  });

  it("um negócio ligado a mais de uma escola atualiza todas", async () => {
    const criar = async (nome: string) => {
      const e = await A.db.escola.create({ data: { nome, origem: "hubspot", fase: "acompanhamento" } });
      await A.db.escolaHubspot.create({ data: { escolaId: e.id, dealId: "800", pipelineId: CS, ehPrincipal: true } });
      return e.id;
    };
    const [sigma, dominus] = [await criar("Sigma"), await criar("Dominus")];
    hs.negocio({ id: "800", dealname: "Sigma e Dominus", pipeline: CS, dealstage: "103948306", createdate: "2025-01-01T12:00:00.000Z", hubspot_owner_id: "801" });
    await A.req(cs, "POST", "/api/hubspot/sync");
    for (const id of [sigma, dominus])
      expect((await A.req(cs, "GET", `/api/escolas/${id}`)).json).toMatchObject({ renovacao: { status: "Renovado" }, cs: "Carla Souza" });
    expect(await A.db.escola.count({ where: { nome: { contains: "Sigma" } } })).toBe(1);
  });

  it("a reconciliação incremental só pede os negócios modificados desde a última leitura", async () => {
    await sincronizarHubspot(A.deps, { tipo: "incremental", por: "agendado" }); // primeira vez vira completa
    hs.chamadas = [];
    A.deps.agora = () => new Date(AGORA.getTime() + 30 * 60_000);
    const r = await sincronizarHubspot(A.deps, { tipo: "incremental", por: "agendado" });
    expect(r).toMatchObject({ tipo: "incremental", lidos: 0 });
    const busca = hs.chamadas.find((c) => c.caminho === "/crm/v3/objects/deals/search")!;
    const desde = AGORA.getTime() - 5 * 60_000; // início da anterior, com 5 min de margem
    for (const g of busca.corpo.filterGroups) expect(g.filters).toContainEqual({ propertyName: "hs_lastmodifieddate", operator: "GT", value: String(desde) });
  });

  it("status e configuração mostram a última leitura; erro do HubSpot fica registrado", async () => {
    await A.req(cs, "POST", "/api/hubspot/sync");
    const st = (await A.req(cs, "GET", "/api/hubspot/status")).json;
    expect(st).toMatchObject({ configurado: true, webhook: true, negocios: 7, ultima: { ok: true, tipo: "completa", novas: 6 } });
    expect((await A.req(cs, "GET", "/api/config")).json.hubspot).toEqual({ ultimaSync: AGORA.toISOString(), negocios: 7 });

    A.deps.hubspot = criarClienteHubspot({ token: "token-errado", fetch: hs.fetch, esperar: async () => undefined });
    const r = await A.req(cs, "POST", "/api/hubspot/sync");
    expect(r.status).toBe(502);
    expect(r.json.erro).toMatch(/token/);
    expect((await A.req(cs, "GET", "/api/hubspot/status")).json.erros[0]).toMatchObject({ tipo: "completa" });
  });

  it("espera e tenta de novo quando o HubSpot limita as requisições", async () => {
    hs.limitar = 2;
    expect((await A.req(cs, "POST", "/api/hubspot/sync")).json).toMatchObject({ novas: 6 });
  });

  it("sem HUBSPOT_TOKEN a sincronização responde 503", async () => {
    A.deps.hubspot = null;
    expect((await A.req(cs, "POST", "/api/hubspot/sync")).status).toBe(503);
  });

  describe("webhook", () => {
    const enviar = (corpo: string, headers: Record<string, string>) =>
      A.app.inject({ method: "POST", url: "/webhooks/hubspot", payload: corpo, headers: { "content-type": "application/json", ...headers } });
    const assinado = (corpo: string, ts = String(AGORA.getTime())) => ({
      "x-hubspot-request-timestamp": ts,
      "x-hubspot-signature-v3": assinarV3(SEGREDO, "POST", "https://painel.futureme.tech/webhooks/hubspot", corpo, ts),
    });
    const evento = JSON.stringify([{ objectId: 401, subscriptionType: "deal.propertyChange", propertyName: "dealstage" }, { objectId: 9, subscriptionType: "contact.creation" }]);

    it("assinatura inválida, ausente ou velha recebe 401", async () => {
      expect((await enviar(evento, {})).statusCode).toBe(401);
      expect((await enviar(evento, { ...assinado(evento), "x-hubspot-signature-v3": "abc" })).statusCode).toBe(401);
      expect((await enviar(evento + " ", assinado(evento))).statusCode).toBe(401); // corpo alterado
      const velho = String(AGORA.getTime() - 6 * 60_000);
      expect((await enviar(evento, assinado(evento, velho))).statusCode).toBe(401);
    });

    it("assinatura válida responde 200 e põe os negócios na fila; o processamento importa o negócio", async () => {
      const fila: string[][] = [];
      A.deps.agendarHubspot = (ids) => fila.push(ids);
      const r = await enviar(evento, assinado(evento));
      expect(r.statusCode).toBe(200);
      expect(JSON.parse(r.body)).toEqual({ recebidos: 1 });
      expect(fila).toEqual([["401"]]);
      const s = await sincronizarHubspot(A.deps, { tipo: "webhook", por: "webhook", dealIds: fila[0]! });
      expect(s).toMatchObject({ tipo: "webhook", lidos: 1, novas: 1 });
      expect((await escolas()).map((e) => e.nome)).toEqual(["Tableau, Sorocaba"]);
    });

    it("sem client secret configurado, recusa tudo", async () => {
      A.deps.cfg.HUBSPOT_CLIENT_SECRET = undefined;
      expect((await enviar(evento, assinado(evento))).statusCode).toBe(401);
    });
  });

  it("depois da importação, o motor cria as tarefas da implantação", async () => {
    await A.req(cs, "POST", "/api/hubspot/sync");
    await A.motor();
    const t = (await A.req(cs, "GET", "/api/tarefas?status=aberta")).json as { regra: string; escolaNome?: string }[];
    expect(t.some((x) => x.regra === "ambiente")).toBe(true); // Horizonte e Sorocaba: passagem feita, falta solicitar o ambiente
  });
});
