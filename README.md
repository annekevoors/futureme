# Painel CS 2027 · back end

Especificação: [ESPEC_BACKEND.md](ESPEC_BACKEND.md). Front end atual: `src/web/painel-frontend.html`.

## Comandos

```bash
npm install            # o .npmrc usa legacy-peer-deps (o npm falha sem isso ao instalar o Prisma 7)
cp .env.example .env   # ajuste DATABASE_URL
npm run db:migrate     # aplica as migrações em src/db/migrations
npm run db:generate    # gera o client Prisma em src/db/generated
npm test               # testes das regras (Vitest)
npm run typecheck
```

## Estrutura (etapa 1)

```
src/domain/   regras puras, sem I/O: recebem a escola e o contexto { hoje, config, feriados }
  modelo.ts     constantes e tipos do modelo 2027 (seção 4)
  datas.ts      days, addD, bizAdd (com feriados), fmt, hojeSaoPaulo
  feriados.ts   feriados nacionais, com Páscoa calculada (decisão D6)
  contexto.ts   criarCtx / mesclarConfig
  escola.ts     fase, pausa, prazos das etapas e transições (seções 4.3, 5.1 e 5.2)
  health.ts     eventos críticos e Health Score (seções 5.3 e 5.4)
  rotinas.ts    as 20 rotinas da seção 6.2, com os textos do front end
  motor.ts      avaliar + reconciliar (seção 6.1, com a correção da rotina "saida")
  tarefas.ts    ações feita / dispensar / adiar / reabrir
src/db/       schema.prisma e migrações (seção 3)
tests/domain/ testes da seção 11, itens 1 a 8
```

Regras de ouro: `/domain` não faz I/O; "hoje" é sempre America/Sao_Paulo e chega por parâmetro;
os textos das tarefas são iguais aos do documento de processos.
