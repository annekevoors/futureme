# Painel CS 2027 · back end

Especificação: [ESPEC_BACKEND.md](ESPEC_BACKEND.md). Front end atual: `src/web/painel-frontend.html`.

## Comandos

```bash
npm install            # o .npmrc usa legacy-peer-deps (o npm falha sem isso ao instalar o Prisma 7)
cp .env.example .env   # ajuste DATABASE_URL e, para login de verdade, GOOGLE_CLIENT_ID/SECRET
npm run db:migrate     # aplica as migrações em src/db/migrations
npm run db:generate    # gera o client Prisma em src/db/generated
npm run dev            # servidor em http://localhost:3000 (recarrega ao salvar)
npm start              # servidor sem recarga
npm test               # regras (tests/domain) e API (tests/api, precisa de TEST_DATABASE_URL)
npm run typecheck
npm run sync:hubspot -- --full   # carga inicial do HubSpot (só leitura; precisa de HUBSPOT_TOKEN)
npm run importar:planilha -- Controle.xlsx --gravar   # importa a planilha de controle do CS (sem --gravar só mostra)
```

Para entrar sem Google em desenvolvimento: `AUTH_DEV=1` no `.env` e abra
`http://localhost:3000/auth/dev?email=seu.nome@futureme.tech&nome=Seu Nome`.
O primeiro usuário vira admin se `ADMIN_EMAILS` estiver vazio.

### HubSpot (só leitura)

1. Crie um Private App no HubSpot com os escopos `crm.objects.deals.read`, `crm.objects.companies.read`,
   `crm.objects.contacts.read` e `crm.objects.owners.read` e ponha o token em `HUBSPOT_TOKEN`.
2. Rode a carga inicial: `npm run sync:hubspot -- --full`. Depois disso, o servidor relê a cada 30 minutos os
   negócios alterados, e o botão "Atualizar HubSpot" faz uma leitura completa.
3. Webhook (opcional, deixa a atualização imediata): no app, aba Webhooks, aponte para `APP_URL/webhooks/hubspot`,
   assine `deal.creation` e `deal.propertyChange` (dealstage, amount, closedate, hubspot_owner_id, dealname) e ponha o
   client secret em `HUBSPOT_CLIENT_SECRET`.

O painel nunca grava nada no HubSpot.

## Estrutura

```
src/domain/     regras puras, sem I/O (etapa 1); também empacotadas para o navegador em /dominio.js
src/db/         schema.prisma, migrações, client gerado, leitura das escolas (escolas.ts) e enums (mapeamento.ts)
src/servicos/   casos de uso: escolas, tarefas, interações, config/rotinas, motor, indicadores, usuários
src/jobs/       fila pg-boss: rotina diária às 06:00 (motor + retrato do Health Score), gatilho por escrita e HubSpot
src/integrations/ cliente do HubSpot (só leitura)
scripts/        sync-hubspot.ts (npm run sync:hubspot)
src/api/        Fastify: app.ts (sessão, erros, estáticos), auth.ts (Google e /auth/dev), rotas.ts (seção 8)
src/web/        painel-frontend.html, servido em /; gerado/dominio.js sai do npm run build:web
tests/domain/   testes das regras (seção 11, itens 1 a 8)
tests/api/      testes da API num banco de teste (item 10 e o resto da seção 8)
```

Regras de ouro: `/domain` não faz I/O; "hoje" é sempre America/Sao_Paulo e chega por parâmetro;
os textos das tarefas são iguais aos do documento de processos.
