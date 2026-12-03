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
```

Para entrar sem Google em desenvolvimento: `AUTH_DEV=1` no `.env` e abra
`http://localhost:3000/auth/dev?email=seu.nome@futureme.tech&nome=Seu Nome`.
O primeiro usuário vira admin se `ADMIN_EMAILS` estiver vazio.

## Estrutura

```
src/domain/     regras puras, sem I/O (etapa 1); também empacotadas para o navegador em /dominio.js
src/db/         schema.prisma, migrações, client gerado, leitura das escolas (escolas.ts) e enums (mapeamento.ts)
src/servicos/   casos de uso: escolas, tarefas, interações, config/rotinas, motor, indicadores, usuários
src/jobs/       fila pg-boss: rotina diária às 06:00 (motor + retrato do Health Score) e gatilho por escrita
src/api/        Fastify: app.ts (sessão, erros, estáticos), auth.ts (Google e /auth/dev), rotas.ts (seção 8)
src/web/        painel-frontend.html, servido em /; gerado/dominio.js sai do npm run build:web
tests/domain/   testes das regras (seção 11, itens 1 a 8)
tests/api/      testes da API num banco de teste (item 10 e o resto da seção 8)
```

Regras de ouro: `/domain` não faz I/O; "hoje" é sempre America/Sao_Paulo e chega por parâmetro;
os textos das tarefas são iguais aos do documento de processos.
