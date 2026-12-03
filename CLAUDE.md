# Painel CS 2027 · back end

Back end do Painel de CS da FutureMe. A especificação completa está em `ESPEC_BACKEND.md`;
o front end atual está em `src/web/painel-frontend.html`. A entrega é feita em etapas (seção 12):
ao final de cada etapa, pare, resuma o que foi feito e espere aprovação para a próxima.

## Comandos

```bash
npm install            # o .npmrc liga legacy-peer-deps (o npm falha sem isso com o Prisma 7)
cp .env.example .env   # DATABASE_URL do PostgreSQL
npm run db:migrate     # cria/aplica migrações (prisma migrate dev)
npm run db:deploy      # aplica migrações em produção (prisma migrate deploy)
npm run db:generate    # gera o client Prisma em src/db/generated (não versionado)
npm run dev            # servidor com recarga (gera /dominio.js antes)
npm test               # Vitest: tests/domain e tests/api (este precisa de TEST_DATABASE_URL)
npm run typecheck      # tsc --noEmit
npm run sync:hubspot -- --full   # carga completa do HubSpot (sem --full: incremental); precisa de HUBSPOT_TOKEN
npm run importar:planilha -- arquivo.xlsx [--gravar]   # planilha "Controle - CS Pedagógico" (sem --gravar só mostra)
```

O Prisma 7 não lê o `.env` sozinho: o `prisma.config.ts` carrega `dotenv/config`.
O `vite` está nas devDependencies de propósito (é peer do Vitest e o legacy-peer-deps não o instala).

## Regras de ouro

- **`src/domain` não faz I/O**: nada de banco, rede, relógio ou `process.env`. Toda regra recebe a
  escola (o agregado `EscolaAgg`) e o contexto `Ctx = { hoje, config, feriados }`, criado com `criarCtx`.
- **"Hoje" é sempre America/Sao_Paulo** (`hojeSaoPaulo()`), calculado fora do domínio e passado como
  parâmetro. Datas de calendário são texto `AAAA-MM-DD`, com aritmética em UTC.
- **Dias úteis pulam fins de semana e feriados nacionais** (`bizAdd(data, n, ctx.feriados)`). Sempre passe
  `ctx.feriados`; chamar `bizAdd` sem eles só serve para testes.
- **Os textos das tarefas são iguais aos do documento de processos** (portados de `const ROTINAS=` no
  front end). Não reescreva títulos nem "porquês" sem pedido explícito.
- Toda regra nova ou alterada em `src/domain` ganha teste em `tests/domain`.
- O front end vai reutilizar `src/domain` (empacotado com esbuild), então ele precisa continuar rodando
  no navegador: sem APIs do Node.

## Decisões já tomadas

- **Por enquanto nada pode ser enviado (decisão de 03/12/2026):** o back end não envia e-mail, Slack nem
  qualquer mensagem, nem para o cliente nem para o time, e não grava nada no HubSpot (sem tickets, sem
  propriedades de negócio). O HubSpot é só leitura. Notificações (etapa 6) e ticket de ambiente (etapa 5)
  só podem ser ligados com aprovação explícita; até lá, no máximo registram no log o que seria feito.

- Seção 13: padrões sugeridos (Google OAuth no domínio da empresa, Render, ticket no HubSpot para o
  ambiente, e-mail para notificações, uso manual/CSV, só feriados nacionais, suporte fora da v1).
- Carnaval e Corpus Christi (pontos facultativos) não contam como feriado; ver `incluirFacultativos`.
- Health Score: o relacionamento fica "sem dado" quando não há ponto focal com nome nem nenhuma interação.
- Registrar a primeira aula põe a escola em Adoção com `faseDesde` = dia do registro (não a data da aula).
- Escolas "Não renovado" são avaliadas pelo motor só pela rotina `saida` (correção do bug da seção 6.1).
- `kickoffAgendado` é um valor do enum de `etapa_implantacao`, não uma etapa da Implantação.
- Login: Google restrito a ALLOWED_DOMAIN; o usuário é criado no primeiro login (papel cs, ou admin via
  ADMIN_EMAILS). O "time de CS" do painel é a lista de usuários ativos com papel cs ou admin.
- `saida.conversa_em` é uma data (o painel registra quando foi a conversa), não um sim/não.
- Status do ponto focal: "Em troca" (o front end antigo usava "Em transição"; a API aceita os dois).
- Tarefas manuais usam os mesmos responsáveis das automáticas: CS, Comercial, Tecnologia, Escola + CS.
- Pesquisas: CSAT só até 60 dias da primeira aula; NPS só entre 83 e 180 dias. Plantão sem registro conta da data
  mais recente entre a primeira aula e `faseDesde`.

## Como o servidor está montado (etapa 2)

- Toda escrita passa por `src/servicos/*`: transação → regra do domínio → auditoria (antes/depois) →
  evento no SSE (`Eventos.emitir`) → `agendarMotor(escolaId)`. Não grave direto pelo Prisma nas rotas.
- A API devolve as escolas no formato de documento do front end antigo (`EscolaDoc` em `src/db/escolas.ts`).
- Numa escola ligada a negócio, só CS responsável e vendedor dão 409 (o HubSpot sempre sobrescreve). Nome, ACV
  e assinatura o HubSpot só preenche quando vazios (seção 7.4); depois são do painel e continuam editáveis.
- O motor roda no servidor (`src/servicos/motor.ts`), em série neste processo.
- Fila (etapa 3, `src/jobs/fila.ts`, pg-boss no próprio Postgres, schema `pgboss`):
  - `motor-diario`: 06:00 America/Sao_Paulo com `missed: "once"`; na partida, se já passou das 06:00 e o
    dia não rodou, roda. `rotinaDiaria` (src/jobs/diario.ts) é idempotente: pula se já rodou hoje.
    Ela roda o motor para todas as escolas e grava o retrato do dia em `health_historico`.
  - `motor-escola`: gatilho por escrita, `sendDebounced` por escola (`MOTOR_ATRASO_MS`), worker em lote.
  - `motor-todas`: quando a configuração muda.
- O pg-boss precisa de `@opentelemetry/api` (peer que o legacy-peer-deps não instala sozinho).
- O front end usa o mesmo `src/domain` via `/dominio.js` (global `Dominio`) para o Health Score e os prazos.
- Testes da API usam `criarAmbiente()` (tests/api/ambiente.ts): relógio fixo em 03/12/2026 e banco limpo.

## HubSpot (etapa 4, só leitura)

- Regras da seção 7.4 em `src/domain/hubspot.ts` (`planejarSync`, puro): comercial antes de CS; acha a escola pelo
  negócio ligado (pode haver várias escolas), pela empresa associada e pela chave do nome — empresa e nome só juntam
  comercial com CS. Escola nova com negócio de mais de 120 dias nunca entra em Implantação. Nome, ACV e assinatura só
  quando vazios; CS sempre do dono do negócio de CS; dono do comercial vai para `vendedor`. Escola excluída não volta.
- `src/integrations/hubspot.ts`: cliente com lista fechada de rotas de leitura (`ROTAS_PERMITIDAS`). Não acrescente
  rota de escrita sem aprovação (restrição "nada pode ser enviado").
- `src/servicos/hubspot.ts`: grava com auditoria (quem = "hubspot", sem o carimbo `sincronizadoEm`), serializado, e
  registra cada leitura em `sincronizacao_hubspot`. Dono do negócio de CS vira usuário (owner id, depois e-mail).
- Fila: `hubspot-reconciliar` a cada 30 min (incremental desde a última leitura, com 5 min de margem; a primeira vira
  completa) e `hubspot-negocios` (webhook). Só ligam com HUBSPOT_TOKEN.
- `POST /webhooks/hubspot`: assinatura v3 com HUBSPOT_CLIENT_SECRET sobre APP_URL + caminho; sem segredo, 401 sempre.
- `escola_hubspot` é única por (escola, negócio), não por negócio. Testes usam `tests/api/hubspot-falso.ts`.

## Planilha de controle do CS

- `src/importacao/planilha.ts` lê a planilha (abas CS EStratégico, ACV - Potencial, Onboarding, Health, Tickets, NPS,
  Config, Dashboard) e `scripts/importar-planilha.ts` grava (origem `planilha`, auditoria quem = "planilha"), roda o motor no fim
  e pode rodar de novo: acha a escola pelo nome (`chaveEscola`) e a planilha sobrescreve ACV, plano, séries,
  expansão, renovação e uso. Fase só na criação. NPS só se a escola ainda não tem NPS.
- Mapeamentos: "Pipeline CS" → situação da renovação (`statusRenovacao`); uso da plataforma → `progresso`, com
  `esperado` = uso ideal do plano da aba Config; anotações do CS → uma interação "Contato" na data da última
  atualização; "Diagnóstico EM" não vira escola; só é escola o que está numa aba de cadastro.
- Renovação aberta com data já passada: a data é tratada como a do ciclo anterior e avança pela vigência (aba ACV,
  1 ano se faltar).
- Novo ACV e ACV adicional da renovação vêm da 1ª tabela "Negociações" da aba Dashboard (até a linha "Total").
  A Maple Bear não entra no ACV adicional (`SEM_ADICIONAL`). O card "ACV adicional" da Visão geral soma esse campo.
- A planilha tem dados de clientes: `*.xlsx` está no .gitignore. Os testes usam uma planilha fictícia.

## Estrutura

```
src/domain/   regras puras (modelo, datas, feriados, contexto, escola, health, rotinas, motor, tarefas, hubspot)
src/db/       schema.prisma, migrations/, generated/ (ignorado), escolas.ts e mapeamento.ts
src/servicos/ casos de uso (escritas com auditoria, motor, HubSpot, indicadores, usuários)
src/integrations/ clientes externos (hubspot.ts, só leitura)
src/importacao/ leitura da planilha de controle do CS
src/jobs/     fila pg-boss (motor diário, gatilhos, HubSpot)
scripts/      sync-hubspot.ts e importar-planilha.ts
src/api/      Fastify: app.ts, auth.ts, rotas.ts
src/web/      front end servido em /; gerado/dominio.js (ignorado) vem do npm run build:web
tests/domain/ testes das regras
tests/api/    testes da API com banco de teste
```

Nos enums do Prisma, o client usa identificadores ASCII e o banco grava o texto do painel via `@map`
(ex.: `Fase.implantacao` ↔ "Implantação"). A conversão para os textos do domínio fica na camada `src/db`.
