import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { criarAmbiente, TEM_BANCO, type Ambiente } from "./ambiente.js";

let A: Ambiente;
let admin: string;
let cs: string;

describe.skipIf(!TEM_BANCO)("API", () => {
  beforeEach(async () => {
    A = await criarAmbiente();
    admin = await A.entrar("ana@futureme.tech", "Ana"); // primeiro usuário: admin
    cs = await A.entrar("felipe@futureme.tech", "Felipe");
  });
  afterEach(async () => A.fechar());

  const novaEscola = async (extra: Record<string, unknown> = {}) => {
    const r = await A.req(cs, "POST", "/api/escolas", { nome: "Escola Piloto", motivo: "piloto", dataAssinatura: "2026-12-01", cs: "Felipe", ...extra });
    expect(r.status).toBe(201);
    return r.json as { id: string; [k: string]: any };
  };

  describe("sessão e papéis", () => {
    it("sem sessão devolve 401", async () => {
      expect((await A.req("", "GET", "/api/escolas")).status).toBe(401);
      expect((await A.req("painel_sessao=forjado.999999999999999", "GET", "/api/me")).status).toBe(401);
    });

    it("/api/me devolve o usuário; o primeiro login vira admin", async () => {
      expect((await A.req(admin, "GET", "/api/me")).json).toMatchObject({ nome: "Ana", papel: "admin" });
      expect((await A.req(cs, "GET", "/api/me")).json).toMatchObject({ nome: "Felipe", papel: "cs" });
    });

    it("leitura só faz GET; usuário desativado perde a sessão", async () => {
      const leitor = await A.entrar("leo@futureme.tech", "Leo");
      const id = (await A.req(leitor, "GET", "/api/me")).json.id;
      expect((await A.req(admin, "PATCH", `/api/usuarios/${id}`, { papel: "leitura" })).status).toBe(200);
      expect((await A.req(leitor, "GET", "/api/escolas")).status).toBe(200);
      expect((await A.req(leitor, "POST", "/api/escolas", { nome: "X", motivo: "teste" })).status).toBe(403);
      await A.req(admin, "PATCH", `/api/usuarios/${id}`, { ativo: false });
      expect((await A.req(leitor, "GET", "/api/escolas")).status).toBe(401);
    });

    it("login de fora do domínio é recusado", async () => {
      const { entrarComGoogle } = await import("../../src/servicos/usuarios.js");
      await expect(entrarComGoogle(A.deps, { email: "x@gmail.com", email_verified: true })).rejects.toThrow("@futureme.tech");
      await expect(entrarComGoogle(A.deps, { email: "x@futureme.tech", email_verified: false })).rejects.toThrow("verificado");
      await expect(entrarComGoogle(A.deps, { email: "Novo@FutureMe.tech", email_verified: true, hd: "futureme.tech", name: "Novo" })).resolves.toMatchObject({
        email: "novo@futureme.tech",
        papel: "cs",
      });
    });

    it("configuração e rotinas são só para admin", async () => {
      expect((await A.req(cs, "PATCH", "/api/config", { prazoCadastro: 45 })).status).toBe(403);
      const r = await A.req(admin, "PATCH", "/api/config", { prazoCadastro: 45 });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ prazoCadastro: 45, equipe: ["Ana", "Felipe"] });
      expect((await A.req(cs, "PATCH", "/api/rotinas/passagem", { ativa: false })).status).toBe(403);
    });
  });

  describe("escolas", () => {
    it("criar fora do HubSpot exige o motivo", async () => {
      const r = await A.req(cs, "POST", "/api/escolas", { nome: "Sem motivo" });
      expect(r.status).toBe(400);
      expect(r.json.detalhes.join()).toContain("motivo");
      const e = await novaEscola();
      expect(e).toMatchObject({ origem: "manual", motivoManual: "piloto", fase: "Implantação", faseDesde: "2026-12-03", cs: "Felipe" });
    });

    it("lista e detalhe trazem o Health Score", async () => {
      const e = await novaEscola();
      const l = await A.req(cs, "GET", "/api/escolas?fase=Implantação");
      expect(l.json).toHaveLength(1);
      expect(l.json[0].health).toMatchObject({ score: null, status: null, cobertura: 0 });
      const d = await A.req(cs, "GET", `/api/escolas/${e.id}`);
      expect(d.json).toMatchObject({ id: e.id, interacoes: [], vinculosHubspot: [] });
      expect((await A.req(cs, "GET", "/api/escolas/00000000-0000-0000-0000-000000000000")).status).toBe(404);
      expect((await A.req(cs, "GET", "/api/escolas/nao-e-uuid")).status).toBe(404);
    });

    it("PATCH em campo do HubSpot numa escola ligada ao HubSpot devolve 409 (item 10)", async () => {
      const e = await novaEscola();
      await A.db.escolaHubspot.create({ data: { escolaId: e.id, dealId: "123", pipelineId: "46696500", ehPrincipal: true } });
      for (const campo of [{ cs: "Ana" }, { vendedor: "Bruno" }]) {
        const r = await A.req(cs, "PATCH", `/api/escolas/${e.id}`, campo);
        expect(r.status).toBe(409);
      }
      // os campos do painel continuam editáveis
      expect((await A.req(cs, "PATCH", `/api/escolas/${e.id}`, { plano: "Anual" })).json.plano).toBe("Anual");
      // nome, ACV e assinatura: o HubSpot só preenche quando vazios, depois quem manda é o painel (seção 7.4)
      const r = await A.req(cs, "PATCH", `/api/escolas/${e.id}`, { nome: "Outro", acv: 1000, dataAssinatura: "2026-11-01" });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ nome: "Outro", acv: 1000, dataAssinatura: "2026-11-01" });
    });

    it("PATCH recusa campos desconhecidos ou calculados pelo servidor", async () => {
      const e = await novaEscola();
      expect((await A.req(cs, "PATCH", `/api/escolas/${e.id}`, { faseDesde: "2020-01-01" })).status).toBe(400);
    });

    it("mudar a fase atualiza faseDesde", async () => {
      const e = await novaEscola();
      await A.db.escola.update({ where: { id: e.id }, data: { faseDesde: new Date("2026-01-01") } });
      const r = await A.req(cs, "PATCH", `/api/escolas/${e.id}`, { fase: "Acompanhamento" });
      expect(r.json).toMatchObject({ fase: "Acompanhamento", faseDesde: "2026-12-03" });
    });

    it("registrar a primeira aula passa para Adoção com faseDesde = hoje", async () => {
      const e = await novaEscola();
      const r = await A.req(cs, "PUT", `/api/escolas/${e.id}/etapas/primeiraAula`, { feita_em: "2026-11-28" });
      expect(r.json).toMatchObject({ fase: "Adoção", faseDesde: "2026-12-03", impl: { primeiraAula: "2026-11-28" } });
      const r2 = await A.req(cs, "PUT", `/api/escolas/${e.id}/etapas/primeiraAula`, { feita_em: null });
      expect(r2.json.impl.primeiraAula).toBeUndefined();
      expect((await A.req(cs, "PUT", `/api/escolas/${e.id}/etapas/inventada`, { feita_em: null })).status).toBe(400);
    });

    it("renovação Não renovado preenche saida.em", async () => {
      const e = await novaEscola();
      const r = await A.req(cs, "PUT", `/api/escolas/${e.id}/renovacao`, { status: "Não renovado", vencimento: "2026-12-31" });
      expect(r.json).toMatchObject({ renovacao: { status: "Não renovado", vencimento: "2026-12-31" }, saida: { em: "2026-12-03" } });
      const s = await A.req(cs, "PUT", `/api/escolas/${e.id}/saida`, { motivo: "Preço", conversaEm: "2026-12-02" });
      expect(s.json.saida).toMatchObject({ motivo: "Preço", em: "2026-12-03", conversaEm: "2026-12-02" });
    });

    it("uso semanal: grava a semana e repete os campos não enviados", async () => {
      const e = await novaEscola();
      await A.req(cs, "POST", `/api/escolas/${e.id}/uso`, { acessoSemanal: 80, progresso: 40, semana: "2026-11-23" });
      const r = await A.req(cs, "POST", `/api/escolas/${e.id}/uso`, { aulasAplicadas: 3 });
      expect(r.json.uso).toMatchObject({ acessoSemanal: 80, progresso: 40, aulasAplicadas: 3 });
      const linhas = await A.db.usoSemanal.findMany({ where: { escolaId: e.id }, orderBy: { semana: "asc" } });
      expect(linhas.map((l) => l.semana.toISOString().slice(0, 10))).toEqual(["2026-11-23", "2026-11-30"]);
    });

    it("pesquisas: nova e edição da mais recente; nota fora da escala dá 400", async () => {
      const e = await novaEscola();
      await A.req(cs, "POST", `/api/escolas/${e.id}/pesquisas`, { tipo: "NPS", nota: 9, data: "2026-11-01", papel: "Decisor" });
      const r = await A.req(cs, "PATCH", `/api/escolas/${e.id}/pesquisas/nps`, { nota: 5 });
      expect(r.json.nps).toEqual({ nota: 5, data: "2026-11-01", papel: "Decisor" });
      expect(r.json.health.criticos).toContain("NPS detrator dado pelo decisor");
      expect((await A.req(cs, "PATCH", `/api/escolas/${e.id}/pesquisas/csat`, { nota: 7 })).status).toBe(400);
      expect(await A.db.pesquisa.count()).toBe(1);
    });

    it("pessoas, calendário e pausas", async () => {
      const e = await novaEscola();
      await A.req(cs, "PUT", `/api/escolas/${e.id}/pessoas/pontoFocal`, { nome: "Maria" });
      await A.req(cs, "PUT", `/api/escolas/${e.id}/pessoas/pontoFocal`, { contato: "maria@escola.br" });
      await A.req(cs, "PUT", `/api/escolas/${e.id}/calendario`, { primeiraAulaAgendada: "2027-02-08", plantao: "Trimestral" });
      const r = await A.req(cs, "PUT", `/api/escolas/${e.id}/pausas`, {
        pausas: [{ de: "2026-12-20", ate: "2027-01-31", desc: "Férias" }, { de: null, ate: null }],
      });
      expect(r.json.pessoas.pontoFocal).toEqual({ nome: "Maria", contato: "maria@escola.br" });
      expect(r.json.calendario).toMatchObject({ primeiraAulaAgendada: "2027-02-08", plantao: "Trimestral" });
      expect(r.json.pausas).toMatchObject([{ de: "2026-12-20", ate: "2027-01-31", desc: "Férias" }]);
      const pid = r.json.pausas[0].id;
      expect((await A.req(cs, "DELETE", `/api/escolas/${e.id}/pausas/${pid}`)).json.pausas).toEqual([]);
    });

    it("toda escrita grava auditoria com antes e depois", async () => {
      const e = await novaEscola();
      await A.req(cs, "PATCH", `/api/escolas/${e.id}`, { plano: "Anual" });
      const a = await A.db.auditoria.findMany({ where: { registro: e.id }, orderBy: { id: "asc" } });
      expect(a).toHaveLength(2);
      expect(a[0]).toMatchObject({ tabela: "escola", antes: null });
      expect(a[1]).toMatchObject({ tabela: "escola", antes: { plano: null }, depois: { plano: "Anual" } });
      const felipe = await A.db.usuario.findUnique({ where: { email: "felipe@futureme.tech" } });
      expect(a[1]!.quem).toBe(felipe!.id);
    });

    it("excluir é só para admin e esconde a escola e as tarefas", async () => {
      const e = await novaEscola();
      await A.motor();
      expect((await A.req(cs, "DELETE", `/api/escolas/${e.id}`)).status).toBe(403);
      expect((await A.req(admin, "DELETE", `/api/escolas/${e.id}`)).status).toBe(204);
      expect((await A.req(cs, "GET", "/api/escolas")).json).toEqual([]);
      expect((await A.req(cs, "GET", "/api/tarefas")).json).toEqual([]);
      expect(await A.db.escola.count()).toBe(1);
    });
  });

  describe("motor e tarefas", () => {
    it("escrita agenda o motor só para a escola; marcar a etapa resolve a tarefa", async () => {
      const e = await novaEscola();
      await A.motor();
      let t = (await A.req(cs, "GET", "/api/tarefas?status=aberta")).json;
      expect(t.map((x: any) => x.regra)).toEqual(["passagem"]);
      expect(t[0]).toMatchObject({ titulo: "Registrar a ficha de passagem e avisar o CS", resp: "Comercial", prazo: "2026-12-02", escolaId: e.id });

      await A.req(cs, "PUT", `/api/escolas/${e.id}/etapas/passagem`, { feita_em: "2026-12-02" });
      await A.motor();
      t = (await A.req(cs, "GET", "/api/tarefas")).json;
      expect(t.find((x: any) => x.regra === "passagem")).toMatchObject({ status: "resolvida", resolvidaEm: "2026-12-03" });
      expect(t.find((x: any) => x.regra === "ambiente")).toMatchObject({ status: "aberta", prazo: "2026-12-03" });
    });

    it("rodar agora registra a execução e é idempotente", async () => {
      await novaEscola();
      const r1 = await A.req(cs, "POST", "/api/motor/rodar");
      expect(r1.json).toMatchObject({ novas: 1, resolvidas: 0, reabertas: 0 });
      const r2 = await A.req(cs, "POST", "/api/motor/rodar");
      expect(r2.json).toMatchObject({ novas: 0, resolvidas: 0, reabertas: 0 });
      const ex = (await A.req(cs, "GET", "/api/motor/execucoes")).json;
      expect(ex).toHaveLength(2);
      expect(ex[0]).toMatchObject({ manual: true, porNome: "Felipe" });
    });

    it("ações nas tarefas: adiar, feita, reabrir, dispensar", async () => {
      await novaEscola();
      await A.req(cs, "POST", "/api/motor/rodar");
      const [t] = (await A.req(cs, "GET", "/api/tarefas")).json;
      const ad = await A.req(cs, "PATCH", `/api/tarefas/${t.id}`, { acao: "adiar" });
      expect(ad.json).toMatchObject({ prazo: "2026-12-07", adiada: 1 }); // max(prazo, hoje=qui) + 2 du
      const fe = await A.req(cs, "PATCH", `/api/tarefas/${t.id}`, { acao: "feita" });
      expect(fe.json).toMatchObject({ status: "feita", feitaEm: "2026-12-03", feitaPor: "Felipe" });
      // motor não mexe em tarefa feita
      expect((await A.req(cs, "POST", "/api/motor/rodar")).json.novas).toBe(0);
      expect((await A.req(cs, "PATCH", `/api/tarefas/${t.id}`, { acao: "reabrir" })).json).toMatchObject({ status: "aberta", feitaPor: null });
      expect((await A.req(cs, "PATCH", `/api/tarefas/${t.id}`, { acao: "dispensar" })).json.status).toBe("dispensada");
      expect((await A.req(cs, "PATCH", `/api/tarefas/${t.id}`, { acao: "apagar" })).status).toBe(400);
    });

    it("tarefa manual e filtros", async () => {
      const e = await novaEscola();
      const r = await A.req(cs, "POST", "/api/tarefas", { escolaId: e.id, titulo: "Ligar para a diretora", resp: "CS", prazo: "2026-12-01" });
      expect(r.status).toBe(201);
      expect(r.json).toMatchObject({ origem: "manual", chave: null, status: "aberta" });
      expect((await A.req(cs, "GET", "/api/tarefas?vence=atrasadas")).json).toHaveLength(1);
      expect((await A.req(cs, "GET", "/api/tarefas?vence=hoje")).json).toHaveLength(0);
      expect((await A.req(cs, "POST", "/api/tarefas", { escolaId: e.id, titulo: "x", resp: "Fulano" })).status).toBe(400);
      // o motor nunca resolve tarefa manual
      await A.req(cs, "POST", "/api/motor/rodar");
      expect((await A.req(cs, "GET", `/api/tarefas?escola=${e.id}&resp=CS`)).json[0].status).toBe("aberta");
    });

    it("desligar uma rotina resolve as tarefas abertas dela", async () => {
      await novaEscola();
      await A.req(cs, "POST", "/api/motor/rodar");
      const r = await A.req(admin, "PATCH", "/api/rotinas/passagem", { ativa: false });
      expect(r.json).toMatchObject({ id: "passagem", ativa: false, abertas: 1 });
      await A.motor();
      expect((await A.req(cs, "GET", "/api/rotinas")).json.find((x: any) => x.id === "passagem").abertas).toBe(0);
    });

    it("interações entram no relacionamento e disparam o motor", async () => {
      const e = await novaEscola();
      await A.req(cs, "PUT", `/api/escolas/${e.id}/pessoas/pontoFocal`, { nome: "Maria" });
      const i = await A.req(cs, "POST", `/api/escolas/${e.id}/interacoes`, { tipo: "Contato", com: "Ponto focal", resumo: "Alinhamento" });
      expect(i.json).toMatchObject({ data: "2026-12-03", por: "Felipe" });
      const d = await A.req(cs, "GET", `/api/escolas/${e.id}`);
      expect(d.json.health.componentes.find((c: any) => c.k === "relac").valor).toBe(1);
      expect((await A.req(cs, "GET", "/api/interacoes")).json).toHaveLength(1);
      expect((await A.req(cs, "DELETE", `/api/interacoes/${i.json.id}`)).status).toBe(204);
      expect((await A.req(cs, "POST", `/api/escolas/${e.id}/interacoes`, { tipo: "Inventado", resumo: "x" })).status).toBe(400);
    });
  });

  describe("tempo real e visão geral", () => {
    it("escritas emitem eventos para o SSE", async () => {
      const e = await novaEscola();
      expect(A.eventos).toContainEqual({ tipo: "mudanca", tabela: "escolas", id: e.id });
      await A.motor();
      expect(A.eventos).toContainEqual({ tipo: "mudanca", tabela: "tarefas", id: null });
    });

    it("GET /api/eventos entrega os eventos como text/event-stream", async () => {
      await A.app.listen({ port: 0, host: "127.0.0.1" });
      const porta = (A.app.server.address() as { port: number }).port;
      const ctrl = new AbortController();
      const res = await fetch(`http://127.0.0.1:${porta}/api/eventos`, { headers: { cookie: cs }, signal: ctrl.signal });
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      const leitor = res.body!.getReader();
      await leitor.read(); // ": conectado"
      A.deps.eventos.emitir("tarefas", "abc");
      const { value } = await leitor.read();
      expect(new TextDecoder().decode(value)).toBe('data: {"tipo":"mudanca","tabela":"tarefas","id":"abc"}\n\n');
      ctrl.abort();
    });

    it("indicadores da visão geral", async () => {
      const e = await novaEscola({ dataAssinatura: "2026-11-02" });
      await A.req(cs, "POST", "/api/motor/rodar");
      await A.req(cs, "PUT", `/api/escolas/${e.id}/renovacao`, { vencimento: "2027-01-15" });
      const r = (await A.req(cs, "GET", "/api/indicadores")).json;
      expect(r).toMatchObject({
        hoje: "2026-12-03",
        escolas: 1,
        porFase: { "Implantação": 1 },
        implantacao: { total: 1, atrasadas: [{ id: e.id, etapa: "Passagem do Comercial", prazo: "2026-11-03", dias: 31 }] },
        cadastroNoPrazo: { percentual: null },
        health: { sem: 1 },
        renovacoes90: [{ id: e.id, vencimento: "2027-01-15", status: "Em aberto" }],
      });
      expect(r.tarefas.vencidas).toBeGreaterThan(0);
    });

    it("sem HUBSPOT_TOKEN, a sincronização com o HubSpot responde 503", async () => {
      expect((await A.req(cs, "POST", "/api/hubspot/sync")).status).toBe(503);
      expect((await A.req(cs, "GET", "/api/hubspot/status")).json).toMatchObject({ configurado: false, ultimaSync: null });
    });
  });
});
