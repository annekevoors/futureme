# Painel CS 2027 · Especificação do back end

Documento de trabalho para construir o back end do Painel de CS da FutureMe com o Claude Code.
Base: documento "Processos CS FutureMe 2027" (versão ajustada) e o front end atual (`painel-frontend.html`, entregue junto com este arquivo).

> **Como usar no Claude Code:** crie uma pasta de projeto e coloque nela este arquivo e o `painel-frontend.html`. Abra o Claude Code na pasta e cole o prompt da seção 14. As decisões em aberto estão na seção 13: responda-as antes ou deixe o Claude Code seguir com os padrões sugeridos.

---

## 1. Objetivo

Hoje o painel roda como uma página única, e os dados ficam num banco embutido. As rotinas automáticas só rodam quando alguém abre o painel. A integração com o HubSpot usa o conector de quem está com a página aberta.

O back end precisa:

1. Guardar os dados num banco próprio (PostgreSQL), com histórico.
2. Rodar as rotinas automáticas no servidor, todos os dias, mesmo sem ninguém abrir o painel.
3. Sincronizar com o HubSpot sozinho:
   - receber os negócios quando o contrato é assinado;
   - manter os dados do comercial atualizados;
   - abrir e acompanhar a solicitação de ambiente.
4. Expor uma API para o front end atual, com login do time.
5. Avisar o CS sobre as tarefas novas e as vencidas (e-mail e/ou Slack, a decidir).

Fora do escopo da primeira versão:
- o módulo de suporte e chamados, que ainda está em alinhamento;
- a leitura automática de uso da plataforma (seção 13, decisão D5);
- a assinatura pelo Clicksign, que continua manual e só é registrada no painel.

---

## 2. Arquitetura sugerida

| Camada | Escolha sugerida | Motivo |
|---|---|---|
| Linguagem | Node.js 20 + TypeScript | As regras do front end já estão em JS e podem ser portadas quase 1:1 |
| API | Fastify + Zod (validação) | Leve e tipado |
| Banco | PostgreSQL + Prisma | Relacional, com migrações versionadas |
| Jobs | pg-boss (fila no próprio Postgres) | Dispensa o Redis |
| Tempo real | Server-Sent Events (SSE) | O front end já reage a mudanças em tempo real |
| Testes | Vitest | Testes das regras de negócio |
| Auth | Google OAuth restrito ao domínio da empresa | Ver a decisão D1 |
| Hospedagem | Render, Railway, Fly.io ou GCP Cloud Run + Cloud SQL | Ver a decisão D2 |

Estrutura de pastas:

```
/src
  /domain        regras puras, sem I/O: health, criticos, prazos, rotinas, datas
  /db            schema Prisma, migrações, repositórios
  /api           rotas Fastify
  /jobs          motor diário, sync HubSpot, notificações
  /integrations  hubspot.ts, email.ts, slack.ts
  /web           front end servido como arquivo estático
/tests
```

Regra de ouro: tudo em `/domain` são funções puras, que recebem a escola e a data de "hoje" e devolvem um resultado. Assim dá para testar cada regra do documento de processos sem banco.

---

## 3. Modelo de dados

### 3.1 `escola`

| Campo | Tipo | Origem | Observação |
|---|---|---|---|
| id | uuid | sistema | |
| nome | text | HubSpot | Nome do negócio sem as etiquetas `[CRESCER 2026]`, o ano e as vírgulas sobrando |
| origem | enum `hubspot` \| `manual` | sistema | Manual só para piloto, cortesia ou teste |
| data_assinatura | date | HubSpot | `closedate` do negócio comercial; se não houver, a `createdate` |
| cs_responsavel_id | fk usuario | HubSpot | Dono do negócio no pipeline de CS |
| vendedor | text | HubSpot | Dono do negócio comercial |
| acv | numeric | HubSpot | `amount_in_home_currency` |
| plano | text | painel | Anual, Semestral, Flexível |
| series | text | painel | |
| alunos_contratados | int | painel | |
| fase | enum | painel / regra | Implantação, Adoção, Acompanhamento, Conclusão e renovação |
| fase_desde | date | sistema | Atualizado sempre que a fase muda |
| objetivos | text | painel | Confirmados no kickoff |
| passagem_texto | text | painel | Motivo da compra, o que foi prometido e riscos percebidos |
| ponto_focal_status | enum | painel | `Ativo`, `Em troca`, `Saiu, sem substituto` |
| troca_em | date | painel | Data da troca de responsável |
| chamado_recorrente | bool | painel | Evento crítico |
| adocao_ok | bool | painel | |
| expansao | text | painel | |
| criada_em, atualizada_em | timestamptz | sistema | |

### 3.2 Tabelas ligadas à escola (1:N ou 1:1)

- **`escola_hubspot`**: uma linha por negócio ligado à escola.
  - Campos: escola_id, deal_id (único), pipeline_id, etapa_id, nome_negocio, eh_principal (bool), atualizado_no_hubspot, sincronizado_em.
  - O negócio do pipeline de CS é o principal.
- **`etapa_implantacao`**: escola_id, etapa (enum, seção 4.2), feita_em (date), feita_por.
  - Inclui também o campo `kickoff_agendado` (date).
- **`pessoa`**: escola_id, papel (`decisor`, `ponto_focal`, `usuario`), nome, contato, hubspot_contact_id.
- **`calendario`** (1:1): inicio_aulas, primeira_aula_agendada, decisao_parceiros, fim_aulas, organizacao (`Bimestral` \| `Trimestral`), plantao (`Bimestral` \| `Trimestral` \| `Conforme a necessidade`).
- **`pausa_letiva`**: escola_id, de, ate, descricao.
- **`uso_semanal`**: escola_id, semana (date da segunda-feira), acesso_semanal (%), progresso (%), esperado (%), aulas_aplicadas, semanas_sem_acesso, fonte (`manual` \| `importacao` \| `api`).
  - O Health Score usa a linha mais recente. O histórico permite gráficos.
- **`pesquisa`**: escola_id, tipo (`CSAT` \| `NPS`), nota, data, papel_respondente.
  - CSAT vai de 1 a 5 e NPS de 0 a 10. Na regra vale a mais recente de cada tipo.
- **`renovacao`** (1:1 por ciclo): escola_id, vencimento, status (enum, seção 4.5), novo_acv.
- **`saida`**: escola_id, motivo (enum), em (date), conversa (bool), obs.
- **`interacao`**: escola_id, data, tipo (enum, seção 4.6), com (papel), resumo, por_usuario_id.
- **`solicitacao_ambiente`**: escola_id, hubspot_ticket_id, status (`Solicitado`, `Em criação`, `Liberado`), solicitado_em, liberado_em, dados (jsonb com o que a Tecnologia precisa).

### 3.3 Tarefas, configuração e auditoria

- **`tarefa`**:
  - Campos: id, chave (único; só para as automáticas), origem (`auto` \| `manual`), regra (id da rotina), escola_id, titulo, porque, responsavel (`CS`, `Comercial`, `Tecnologia`, `Escola + CS`), prazo, status (`aberta`, `feita`, `dispensada`, `resolvida`), adiada (int), feita_em, feita_por, resolvida_em, criada_em.
  - Chave das automáticas: `a_{rotina}_{escola_id}_{complemento}`. Ela garante que a mesma tarefa não seja criada duas vezes.
- **`config`**: uma linha só, em jsonb, com o padrão da seção 4.1, mais `rotinas: { [id]: { ativa: bool } }`.
- **`execucao_motor`**: em, por (usuário ou `agendado`), novas, resolvidas, reabertas, manual (bool), duracao_ms, erros (jsonb).
- **`usuario`**: id, nome, email, papel (`admin`, `cs`, `leitura`), hubspot_owner_id, ativo.
- **`auditoria`**: quem, quando, tabela, registro, antes, depois. Toda escrita da API grava aqui.

---

## 4. Constantes do modelo 2027

### 4.1 Configuração padrão

```json
{
  "pesos": { "uso": 40, "progresso": 30, "relac": 15, "nps": 10, "csat": 5 },
  "faixas": { "saudavel": 70, "atencao": 40 },
  "prazoCadastro": 30,
  "adocaoSemanas": 8,
  "rotinas": {}
}
```

### 4.2 Etapas da Implantação, em ordem

| chave | nome | responsável | o que conta como feito |
|---|---|---|---|
| passagem | Passagem do Comercial | Comercial | Ficha de passagem registrada e CS avisado |
| ambSol | Ambiente solicitado | CS | Pedido pelo formulário único |
| ambLib | Ambiente liberado | Tecnologia | Ambiente criado e código gerado |
| boasVindas | Boas-vindas | CS | E-mail com link de agendamento |
| kickoff | Kickoff | CS | Pessoas-chave, objetivos, calendário e primeira aula agendada |
| treinamento | Treinamento | CS | Professores responsáveis treinados |
| cadastro | Cadastro pronto | Escola + CS | 100% dos professores e 70% dos alunos |
| primeiraAula | Primeira aula | CS | Aula acompanhada pelo CS |

### 4.3 Prazo de cada etapa

O prazo conta a partir da etapa anterior. "du" quer dizer dias úteis.

| etapa | prazo |
|---|---|
| passagem | assinatura + 1 du |
| ambSol | passagem + 1 du |
| ambLib | ambSol + 3 du |
| boasVindas | ambLib + 1 du |
| kickoff | boasVindas + 7 dias corridos |
| treinamento | kickoff + 7 dias corridos |
| cadastro | assinatura + `prazoCadastro` dias corridos |
| primeiraAula | data de `calendario.primeira_aula_agendada` |

Se a etapa anterior não foi feita, a etapa não tem prazo (null).

### 4.4 Funções de data

- `days(a, b)` = b − a em dias corridos; se b for omitido, vale "hoje".
- `addD(d, n)` soma n dias corridos.
- `bizAdd(d, n)` soma n dias úteis, pulando sábado e domingo.
  - **Melhoria:** pular também os feriados nacionais. Usar uma tabela `feriado` ou uma biblioteca.
- "Hoje" sempre no fuso `America/Sao_Paulo`.

### 4.5 Listas

- **Status da renovação:** Em aberto, Proposta enviada, Em fechamento, Em assinatura, Renovado, Não renovado.
- **Motivos de saída:** Preço, Baixo uso, Troca de gestão, Orçamento, Concorrente, Outro.

### 4.6 Tipos de interação

Contato, Kickoff, Treinamento, Plantão de dúvidas, Reunião de resultados, Negociação, Conversa de saída, Outro.

---

## 5. Regras de negócio

As regras vão para `/domain`, cada uma com testes.

### 5.1 Fase

- Registrar a etapa `primeiraAula` faz a escola passar para **Adoção** (`fase_desde` = dia em que a etapa foi registrada no painel, e não a data da aula; decidido em 03/12/2026).
- Mudar a fase sempre atualiza `fase_desde`.
- Quando o status da renovação vira `Não renovado`, preencher `saida.em` (se estiver vazio).

### 5.2 Pausa letiva

A escola está em pausa quando "hoje" cai entre `de` e `ate` de alguma pausa. Durante a pausa:
- as rotinas marcadas com `pausa` (seção 6) não geram tarefas;
- o evento crítico de "semanas sem acesso" não conta.

### 5.3 Eventos críticos

Cada evento crítico, sozinho, coloca a escola **Em risco**, qualquer que seja a nota:

1. O status do ponto focal é `Saiu, sem substituto`.
2. `semanas_sem_acesso` ≥ 3 e a escola não está em pausa.
3. O NPS mais recente tem nota ≤ 6 e foi respondido pelo **Decisor**.
4. `chamado_recorrente` = true.
5. A escola está em Adoção há mais de `adocaoSemanas` × 7 dias e `adocao_ok` = false.

### 5.4 Health Score

Componentes, cada um normalizado de 0 a 1:

| componente | peso | valor | sem dado quando |
|---|---|---|---|
| uso | 40 | min(1, acesso_semanal / 100) | acesso_semanal vazio |
| progresso | 30 | min(1, progresso / esperado) | progresso vazio ou esperado vazio ou zero |
| relac | 15 | (A + B) / 2 | sem ponto focal com nome e sem nenhuma interação (decidido em 03/12/2026) |
| nps | 10 | nota / 10 | sem NPS |
| csat | 5 | (nota − 1) / 4 | sem CSAT |

O relacionamento soma duas partes:
- **A** = 1 se há ponto focal com nome e o status dele não é `Saiu, sem substituto`; senão 0.
- **B** depende da data da última interação: 1 se foi há até 30 dias, 0,5 se foi há 31 a 60 dias, 0 se foi há mais de 60 dias ou se não há interação.

Cálculo:
- Só entram os componentes que têm dado. Os pesos deles são redistribuídos (é a regra de "dados faltantes" do documento).
- `score = round( Σ(valor × peso) / Σ(peso dos que têm dado) × 100 )`. Se nenhum componente tiver dado, o score é null.
- `cobertura` = Σ(peso dos que têm dado) / Σ(todos os pesos). Mostrar no front end.
- Status:
  - se há algum evento crítico, **Em risco**;
  - se o score é null, sem status;
  - se o score é ≥ `faixas.saudavel`, **Saudável**;
  - se o score é ≥ `faixas.atencao`, **Atenção**;
  - senão, **Em risco**.
- A função devolve `{ score, componentes[], cobertura, status, criticos[] }`.
- Gravar um retrato diário em `health_historico` (escola_id, data, score, status, cobertura), para os gráficos de tendência.

---

## 6. Rotinas automáticas

O motor roda todos os dias às 06:00 de Brasília. Também roda depois de qualquer escrita que mude dados de uma escola, só para aquela escola e com um atraso de alguns segundos, e quando alguém clica em "Rodar agora".

### 6.1 Algoritmo do motor

```
quero = {}
para cada escola avaliável:
  para cada rotina ativa (config.rotinas[id].ativa !== false):
    pular se a escola está em pausa e a rotina tem pausa=1
    pular se a rotina tem impl=1 e a fase ≠ Implantação
    pular se a rotina tem semImpl=1 e a fase = Implantação
    para cada tarefa t que a rotina devolve:
      quero[chave(rotina, escola, t.c)] = t

para cada (chave, t) em quero:
  se não existe tarefa com essa chave: criar (origem auto, status aberta, prazo = t.p ou hoje)
  se existe e está "resolvida": reabrir (status aberta, porque = t.w,
                                 prazo = t.fixo ? manter o atual : t.p)
  se existe e está aberta, feita ou dispensada: não mexer

para cada tarefa auto aberta cuja chave não está em quero e cuja escola existe:
  marcar como resolvida (resolvida_em = hoje)

gravar execucao_motor e manter só as últimas 90
```

A chave é `"a_" + rotina + "_" + escola_id + "_" + c`, trocando os caracteres fora de `[A-Za-z0-9_-]` por `-`.

> **Bug no front end atual que deve ser corrigido no back end:** a lista de escolas avaliáveis exclui as escolas com renovação `Não renovado`, e por isso a rotina `saida` nunca dispara. Corrigir assim:
> - as escolas `Não renovado` são avaliadas **só** pela rotina `saida`;
> - as demais escolas são avaliadas por todas as rotinas.

### 6.2 Tabela das rotinas

Legenda das colunas:
- **c**: complemento da chave;
- **resp**: responsável;
- **impl**: só para escolas em Implantação;
- **semImpl**: nunca para escolas em Implantação;
- **pausa**: não roda durante a pausa letiva;
- **fixo**: a tarefa mantém o prazo original quando é reaberta.

| id | grupo | filtros | dispara quando | tarefa (c · resp · prazo) |
|---|---|---|---|---|
| passagem | Implantação | impl | sem `passagem` e com data de assinatura | "Registrar a ficha de passagem e avisar o CS" (`""` · Comercial · prazo da etapa passagem) |
| ambiente | Implantação | impl | `passagem` feita e sem `ambSol`; ou `ambSol` feito e sem `ambLib` | "Solicitar o ambiente pelo formulário único" (`sol` · CS · prazo de ambSol) ou "Cobrar a liberação do ambiente com a Tecnologia" (`lib` · Tecnologia · prazo de ambLib) |
| boasvindas | Implantação | impl | `ambLib` feito e sem `boasVindas`; ou boas-vindas enviado, sem `kickoff_agendado`, sem `kickoff` e hoje ≥ boasVindas + 2 du | "Enviar o e-mail de boas-vindas com link de agendamento" (`email` · CS · prazo de boasVindas) ou "Ligar para a escola: kickoff ainda sem agendamento" (`ligar` · CS · boasVindas + 2 du) |
| kickoff | Implantação | impl | `boasVindas` feito e sem `kickoff`; ou `kickoff` feito e sem data da primeira aula | "Realizar o kickoff" (`""` · CS · prazo de kickoff) ou "Registrar a data da primeira aula combinada no kickoff" (`aula` · CS · data do kickoff) |
| treinamento | Implantação | impl | `kickoff` feito e sem `treinamento` | "Treinar os professores responsáveis" (`""` · CS · prazo de treinamento) |
| cadastro | Implantação | impl | sem `cadastro`, com assinatura, e hoje ≥ P − 7 | "Garantir o cadastro de professores e alunos" (`""` · Escola + CS · P) |
| primeiraaula | Implantação | impl | primeira aula agendada, sem `primeiraAula`, e hoje ≥ data − 3 | "Acompanhar a primeira aula" (`""` · CS · data agendada) |
| csat | Pesquisas | pausa | `primeiraAula` feita há no máximo 60 dias e sem CSAT | "Enviar o CSAT da primeira aula" (`""` · CS · primeiraAula + 2 du) |
| nps | Pesquisas | pausa | entre 83 e 180 dias desde `primeiraAula` e sem NPS | "Enviar o NPS de 3 meses" (`""` · CS · primeiraAula + 90) |
| adocao | Adoção | pausa | fase = Adoção e `aulas_aplicadas` ≥ 2 | "Contato com o ponto focal após a aula N" (`aulaN` · CS · hoje + 2 du · fixo) |
| adocaofim | Adoção | — | fase = Adoção | Se Saudável e 28 dias ou mais em Adoção: "Confirmar 4 semanas Saudável e mover para Acompanhamento" (`ok` · CS · hoje + 3 du · fixo). Se passou de adocaoSemanas × 7 dias e não está Saudável: "Adoção vencida: escola vai para Em risco" (`risco` · CS · hoje + 3 du · fixo) |
| atencao | Health Score | semImpl, pausa | status = Atenção | "Contato com o ponto focal e plano de ação (Atenção)" (`AAAA-MM` · CS · hoje + 5 du · fixo) |
| risco | Health Score | semImpl, pausa | status = Em risco | "Reunião com o ponto focal (Em risco)", com os eventos críticos no "porquê" (`AAAA-MM` · CS · hoje + 3 du · fixo) |
| detrator | Health Score | — | NPS ≤ 6 | "Retorno ao detrator de NPS (nota)" (data do NPS · CS · data do NPS + 2 · fixo) |
| troca | Health Score | — | `troca_em` preenchido e nenhuma interação desde essa data | "Contato com o novo responsável" (troca_em · CS · troca_em + 3 du) |
| resultados | Acompanhamento | pausa | fase Acompanhamento ou Conclusão, e 60 dias (bimestral) ou 90 dias (trimestral) ou mais desde a última reunião de resultados (ou desde `fase_desde`) | "Reunião de resultados (bimestral/trimestral)" (data da última · CS · hoje + 5 du · fixo) |
| plantao | Acompanhamento | pausa | fase Adoção ou Acompanhamento, plantão ≠ "Conforme a necessidade", e 60 ou 90 dias ou mais desde o último plantão (ou, se não houver, desde a data mais recente entre `primeiraAula` e `fase_desde`) | "Plantão de dúvidas (frequência)" (data do último · CS · hoje + 5 du · fixo) |
| janela | Renovação | — | faltam de 0 a 60 dias para `decisao_parceiros`, a fase ≠ Conclusão e a renovação não está fechada | "Iniciar Conclusão e renovação" (data da decisão · CS · hoje + 5 du) |
| regua | Renovação | — | `vencimento` definido e status ≠ Renovado / Não renovado | Com 60 dias ou menos e status "Em aberto": "Enviar a proposta de renovação" (`60:vencimento` · CS · vencimento − 60). Com 30 dias ou menos e status ≠ "Em assinatura": "Fechar a renovação e atualizar os dados contratuais" (`30:vencimento` · CS · vencimento − 30) |
| saida | Renovação | — | status = Não renovado | Sem motivo: "Conversa de saída com o decisor e motivo registrado" (`motivo` · CS · saida.em + 5 du). Com 175 dias ou mais desde a saída: "Contato de reconquista" (`reconquista` · CS · saida.em + 182) |

Detalhes de algumas regras:
- **cadastro:** P = o menor valor entre (assinatura + prazoCadastro) e a data da primeira aula agendada.
- **adocao:** N é o maior valor de [6, 4, 2] que seja ≤ `aulas_aplicadas`. A rotina gera uma tarefa só, a da aula mais alta atingida.

Os textos completos do campo "porquê" de cada tarefa estão no front end: em `painel-frontend.html`, procurar `const ROTINAS=`. Portar os textos iguais.

### 6.3 Notificações

Sugestão para a primeira versão:
- **E-mail diário às 07:00 para cada CS:** tarefas que vencem hoje, tarefas vencidas e tarefas novas do motor.
- **Alerta imediato** quando uma escola passa para Em risco ou quando uma implantação atrasa.

Os canais estão na decisão D4.

---

## 7. Integração com o HubSpot

### 7.1 Acesso

- Criar um **Private App** no HubSpot (portal 23659867) com os escopos:
  - `crm.objects.deals.read` e `crm.objects.deals.write`;
  - `crm.objects.companies.read`;
  - `crm.objects.contacts.read`;
  - `crm.objects.owners.read`;
  - `tickets` (leitura e escrita).
- Guardar o token em variável de ambiente (`HUBSPOT_TOKEN`). Nunca colocar o token no código.

### 7.2 Pipelines e estágios

| Pipeline | ID | Uso |
|---|---|---|
| Comercial Escolas | 28258223 | Estágio **Contrato assinado** `168964269` marca a entrada de escola nova |
| Grandes contas | — | Estágio **Contrato assinado** `168899661` |
| SUP Jornada do Futuro (CS) | 46696500 | Pipeline de CS; o negócio daqui é o principal da escola |

Estágios do pipeline de CS e a fase do painel que corresponde a cada um. A fase só é aplicada quando a escola é criada; depois, quem muda a fase é o painel.

| Estágio | ID | Fase inicial no painel |
|---|---|---|
| Escolas nova/base | 103948303 | Implantação |
| Agendamento Embarque | 103948304 | Implantação |
| Embarque pedagógico | 103948305 | Implantação |
| Reunião bimestral 1 | 159323564 | Acompanhamento |
| Formação complementar | 1219677088 | Acompanhamento |
| Reunião bimestral 2 | 96399428 | Acompanhamento |
| Acompanhamento professores | 96499278 | Acompanhamento |
| Reunião bimestral 3 | 96499276 | Acompanhamento |
| Acompanhamento | 1219677089 | Acompanhamento |
| Reunião bimestral 4 | 100023336 | Acompanhamento |
| Reunião de resultados | (confirmar ID) | Acompanhamento |
| Renovado | 103948306 | Conclusão e renovação + renovação "Renovado" |
| Não renovado | 1219677090 | Conclusão e renovação + renovação "Não renovado" + saída |

URL de um negócio: `https://app.hubspot.com/contacts/23659867/record/0-3/{dealId}`

### 7.3 Como sincronizar

1. **Webhook** (caminho rápido): assinar `deal.creation` e `deal.propertyChange` (para `dealstage`, `amount`, `closedate`, `hubspot_owner_id` e `dealname`).
   - Validar a assinatura `X-HubSpot-Signature-v3`.
   - Responder 200 rápido e colocar o processamento na fila.
2. **Reconciliação a cada 30 minutos** (rede de segurança): usar a busca `POST /crm/v3/objects/deals/search` com dois filtros em OR:
   - `pipeline = 46696500`;
   - `dealstage IN [168964269, 168899661]`.

   Também filtrar `hs_lastmodifieddate > última sincronização` e paginar até o fim.
3. **Carga inicial completa:** um comando `npm run sync:hubspot -- --full`.

Propriedades lidas: `dealname`, `amount_in_home_currency`, `closedate`, `createdate`, `hubspot_owner_id`, `dealstage`, `pipeline` e `hs_lastmodifieddate`. Também ler as associações com empresa e contatos.

### 7.4 Regras de importação

Essas regras já estão implementadas no front end, na função `hubSync`.

- **Ordem:** processar primeiro os negócios comerciais e depois os do pipeline de CS. Assim o negócio de CS fica com a palavra final.
- **Encontrar a escola**, nesta ordem:
  1. pelo `deal_id` já ligado;
  2. **pela empresa associada no HubSpot** (melhoria; o front end usa só o nome);
  3. pela chave do nome: tirar o que está entre `[...]` e os anos `20xx`, pegar o texto antes da primeira vírgula, tirar os acentos e deixar em minúsculas. **Só vale para juntar um negócio comercial com um negócio de CS.** Dois negócios do mesmo pipeline nunca são unidos pelo nome: o Tableau Taubaté e o Tableau Sorocaba têm a mesma chave.
  4. Um negócio pode estar ligado a mais de uma escola. Exemplo: Sigma e Dominus dividem o mesmo negócio. Nesse caso, a atualização vale para todas as escolas ligadas.
- **Escola nova:**
  - fase pela tabela da seção 7.2, com uma exceção: um negócio criado há mais de 120 dias nunca entra como Implantação, e sim como Acompanhamento. No HubSpot, quase todas as escolas da base estão paradas em "Embarque pedagógico";
  - se veio do pipeline de CS, marcar a etapa `passagem` com a `createdate` do negócio;
  - se a fase não for Implantação, marcar todas as etapas de implantação com a data de assinatura e `adocao_ok` = true. É a regra das escolas que já estavam na base: sem isso, elas geram alertas falsos de implantação atrasada.
- **Campos que vêm do HubSpot:**
  - `cs_responsavel` é sempre sobrescrito pelo dono do negócio de CS;
  - `nome`, `acv` e `data_assinatura` só são preenchidos quando estão vazios. Depois disso, quem manda é o painel (decisão de 03/12: a planilha de controle tem os valores corretos de ACV).
- **Responsáveis:** o dono do negócio comercial é gravado em `vendedor`, não em CS. O dono do negócio de CS vira o CS responsável, ligado a `usuario.hubspot_owner_id`.
- **Passagem:** quando aparece um negócio do pipeline de CS para uma escola sem passagem, marcar `passagem` com a `createdate` desse negócio.
- **Renovação:** quando o estágio muda para Renovado ou Não renovado, atualizar `renovacao.status`. Para Não renovado, preencher também `saida.em`.
- **O que o painel não faz:** apagar escolas nem mudar a fase quando o negócio anda no HubSpot (só nos dois estágios de renovação acima).

### 7.5 Solicitação de ambiente

Depende da decisão D3.

1. Quando a etapa `passagem` é marcada, o back end cria um **ticket** no pipeline "Criação de ambiente". O pipeline pode ser criado pelo próprio back end, com os estágios Solicitado → Em criação → Liberado.
   - O ticket é associado à empresa e ao negócio.
   - Ele leva os dados que a Tecnologia precisa: escola, CNPJ, séries, turmas, número de alunos, admin da plataforma e prazo (ambSol + 3 du).
2. Ao criar o ticket, marcar `ambSol` com a data de hoje.
3. Quando o ticket chega a "Liberado" (via webhook `ticket.propertyChange` ou via reconciliação), marcar `ambLib` com a data da mudança.
4. Opcional: enviar para o HubSpot as datas dos marcos (kickoff, primeira aula) como propriedades customizadas do negócio de CS. Assim o comercial vê o andamento sem abrir o painel.

---

## 8. API

Todas as rotas ficam sob `/api` e exigem sessão. As respostas são em JSON e as datas em `AAAA-MM-DD`.

```
GET    /api/me
GET    /api/config                      PATCH /api/config            (admin)

GET    /api/escolas?fase=&cs=&status=&q=
GET    /api/escolas/:id                 → escola + health + etapas + pessoas + calendário + pausas + uso atual + pesquisas + renovação + saída + vínculos HubSpot
POST   /api/escolas                     (só origem manual; exige motivo: piloto/cortesia/teste)
PATCH  /api/escolas/:id                 (recusa CS responsável e vendedor quando a escola tem negócio ligado → 409; nome, ACV e assinatura são do painel, seção 7.4)
DELETE /api/escolas/:id                 (admin; exclusão lógica)

PUT    /api/escolas/:id/etapas/:etapa   { feita_em | null }
PUT    /api/escolas/:id/pessoas/:papel
PUT    /api/escolas/:id/calendario
POST   /api/escolas/:id/pausas          DELETE /api/escolas/:id/pausas/:pid
POST   /api/escolas/:id/uso             (registro semanal)
POST   /api/escolas/:id/pesquisas
PUT    /api/escolas/:id/renovacao
PUT    /api/escolas/:id/saida

GET    /api/escolas/:id/interacoes      POST /api/escolas/:id/interacoes   DELETE /api/interacoes/:id

GET    /api/tarefas?status=&resp=&cs=&escola=&vence=hoje|atrasadas|semana
POST   /api/tarefas                     (manual)
PATCH  /api/tarefas/:id                 { acao: "feita" | "dispensar" | "adiar" | "reabrir" }   adiar = +2 du a partir do maior entre o prazo e hoje

GET    /api/rotinas                     (definição + ativa + contagem de tarefas abertas)
PATCH  /api/rotinas/:id                 { ativa }
POST   /api/motor/rodar                 (manual; registra execucao_motor)
GET    /api/motor/execucoes

POST   /api/hubspot/sync                (manual)
GET    /api/hubspot/status              (última sync, erros, negócios lidos)
POST   /webhooks/hubspot                (público, valida assinatura)

GET    /api/eventos                     (SSE: emite {tipo, tabela, id} a cada mudança)
GET    /api/indicadores                 (visão geral: implantações atrasadas, % cadastro no prazo, distribuição de Health Score, renovações dos próximos 90 dias)
```

Os indicadores da visão geral são calculados no servidor. As regras são as mesmas da tela "Visão geral" do front end; procurar `function vVisao` no HTML.

---

## 9. Adaptação do front end

O front end atual usa três pontos do ambiente de artefatos que precisam ser trocados:

| Hoje (no HTML) | Trocar por |
|---|---|
| `claude.use("db")`, `db.collection(c).onSnapshot`, `db.doc(p).set/update/delete` (funções `write`, `del` e o bloco `INÍCIO`) | Um cliente fino `api.ts`: carrega tudo via GET, escreve via PATCH/POST e escuta `/api/eventos` (SSE) para recarregar o que mudou |
| `claude.use("user")` (`ME.id`, `ME.name`) | `GET /api/me` |
| `claude.use("mcp")` + `hubSync()` (bloco `HUBSPOT`) | O botão "Atualizar HubSpot" passa a chamar `POST /api/hubspot/sync`; a importação sai do navegador |
| `motor()` e `avaliar()` rodando no navegador | `POST /api/motor/rodar`; o front end só exibe as tarefas |

Plano:
1. Manter o HTML como está. Ele é servido pelo Fastify em `/`.
2. Trocar só a camada de dados e remover do navegador a lógica que foi para o servidor (o motor e a sincronização com o HubSpot).
3. O Health Score pode continuar calculado no front end, para dar resposta imediata enquanto se edita, desde que use **o mesmo módulo** de `/domain`. O caminho mais simples é empacotar `/domain` com esbuild para o navegador.

---

## 10. Migração dos dados atuais

O banco do painel publicado tem as coleções `escolas`, `tarefas`, `interacoes`, `config` e `execucoes` (documentos JSON, com os campos descritos na seção 3).

1. Exportar as coleções em JSON. Posso gerar esse arquivo a pedido no claude.ai.
2. Rodar o script `scripts/importar-painel.ts`, que converte os documentos aninhados (`impl`, `pessoas`, `calendario`, `uso`, `csat`, `nps`, `renovacao`, `saida`, `hubspot`) para as tabelas.
3. Rodar a sincronização completa com o HubSpot, para criar ou completar os vínculos.

Para referência, a forma do documento `escolas` no banco atual é:

```json
{
  "nome": "", "dataAssinatura": "AAAA-MM-DD", "cs": "", "plano": "", "series": "", "alunosContratados": 0, "acv": 0,
  "fase": "Implantação", "faseDesde": "AAAA-MM-DD",
  "impl": { "passagem": "data", "ambSol": "data", "ambLib": "data", "boasVindas": "data", "kickoff": "data", "kickoffAgendado": "data", "treinamento": "data", "cadastro": "data", "primeiraAula": "data" },
  "pessoas": { "decisor": {"nome":"","contato":""}, "pontoFocal": {"nome":"","contato":""}, "usuarios": {"nome":"","contato":""} },
  "pontoFocalStatus": "", "trocaEm": "data",
  "calendario": { "inicioAulas":"", "primeiraAulaAgendada":"", "decisaoParceiros":"", "fimAulas":"", "organizacao":"Bimestral", "plantao":"Bimestral" },
  "pausas": [ {"de":"","ate":"","desc":""} ],
  "uso": { "acessoSemanal":0, "progresso":0, "esperado":0, "aulasAplicadas":0, "semanasSemAcesso":0 },
  "chamadoRecorrente": false, "adocaoOk": false,
  "csat": {"nota":0,"data":""}, "nps": {"nota":0,"data":"","papel":""},
  "renovacao": {"vencimento":"","status":"","novoAcv":0}, "saida": {"motivo":"","em":"","conversa":false,"obs":""},
  "objetivos": "", "passagemTexto": "", "expansao": "",
  "origem": "hubspot", "hubspot": { "ids": [], "dealId": "", "etapa": "", "nomeNegocio": "", "vendedor": "", "atualizadoNoHubspot": "", "sincronizadoEm": "" }
}
```

---

## 11. Testes obrigatórios

Cada item abaixo vira pelo menos um teste em `/tests/domain`.

1. **Health Score:**
   - com todos os dados;
   - sem NPS e sem CSAT, conferindo a redistribuição dos pesos;
   - sem nenhum dado, devolvendo score null;
   - progresso com esperado 0 conta como sem dado.
2. **Eventos críticos:** cada um dos 5 eventos, sozinho, força Em risco mesmo com score 90.
3. **Pausa letiva:**
   - as rotinas com `pausa` não geram tarefas;
   - o evento de semanas sem acesso é ignorado durante a pausa.
4. **Prazos:**
   - `bizAdd("2026-12-04", 1)` = `2026-12-07` (sexta + 1 du = segunda);
   - cada prazo da tabela da seção 4.3.
5. **Motor:**
   - é idempotente: duas execuções seguidas não criam tarefas novas;
   - resolve a tarefa quando a condição some;
   - reabre a tarefa resolvida quando a condição volta, respeitando o `fixo`;
   - não mexe em tarefas feitas ou dispensadas.
6. **Filtros:**
   - as rotinas `impl` não rodam fora da Implantação;
   - as rotinas `semImpl` não rodam dentro dela.
7. **adocao:** com 5 aulas aplicadas, gera só a tarefa da aula 4.
8. **saida:** uma escola Não renovado sem motivo gera a tarefa de conversa de saída. Esse é o bug corrigido da seção 6.1.
9. **HubSpot:**
   - negócio comercial e negócio de CS da mesma escola viram uma escola só;
   - o dono do negócio comercial não vira CS;
   - o estágio Não renovado preenche `saida.em`;
   - uma escola da base em "Reunião bimestral 2" entra em Acompanhamento com as etapas marcadas;
   - o webhook com assinatura inválida recebe 401.
10. **API:** um PATCH em campo vindo do HubSpot, numa escola ligada ao HubSpot, devolve 409.

---

## 12. Entregas em etapas

| Etapa | Entrega | Pronto quando |
|---|---|---|
| 1 | Projeto, schema Prisma, `/domain` com regras e testes | Todos os testes da seção 11 (itens 1 a 8) passam |
| 2 | API + auth + auditoria + SSE | O front end adaptado lê e grava tudo pela API |
| 3 | Motor no servidor (cron 06:00 + gatilho por escrita) + execucoes | O painel mostra as tarefas mesmo sem ninguém abrir no dia anterior |
| 4 | HubSpot: carga inicial, reconciliação de 30 min, webhook | Os 36 negócios atuais aparecem como escolas sem duplicata |
| 5 | Ticket de ambiente + marcos ambSol/ambLib automáticos | Mover o ticket para "Liberado" marca a etapa no painel |
| 6 | Notificações (e-mail diário e alertas) | Cada CS recebe o resumo às 07:00 |
| 7 | Deploy, backups diários, migração dos dados do painel atual | Painel em produção no domínio da empresa |

---

## 12.1 Restrição em vigor (03/12/2026)

Por enquanto **nada pode ser enviado**: nenhum e-mail ou mensagem (para escolas ou para o time) e nenhuma gravação no HubSpot. A integração com o HubSpot é só leitura. As etapas 5 (ticket de ambiente) e 6 (notificações) ficam sem envio até nova aprovação; se forem construídas antes disso, apenas registram em log o que seria feito.

## 13. Decisões em aberto

| # | Decisão | Padrão sugerido se ninguém decidir |
|---|---|---|
| D1 | Login: Google Workspace? Microsoft? | Google OAuth restrito ao domínio da FutureMe |
| D2 | Onde hospedar | Render (web + Postgres gerenciado), por ser o mais simples de manter |
| D3 | Quem cria o ambiente e por qual canal | Ticket no HubSpot, no pipeline "Criação de ambiente" |
| D4 | Canal das notificações | E-mail (Resend ou SMTP da empresa); Slack depois |
| D5 | De onde vêm os dados de uso (acesso semanal, progresso, aulas aplicadas) | Primeira versão: registro manual semanal e importação de planilha CSV. Depois, ler da plataforma por API ou banco |
| D6 | Feriados no cálculo de dias úteis | Feriados nacionais; municipais ficam de fora |
| D7 | Workflow de "Contrato assinado" (campos obrigatórios e criação do negócio de CS) | Configurado no HubSpot pelo time; o back end só lê |
| D8 | Suporte e chamados | Fora da primeira versão; só o campo `chamado_recorrente` |

---

## 14. Prompt inicial para o Claude Code

Cole isto no Claude Code, dentro da pasta com este arquivo e o `painel-frontend.html`:

```
Leia ESPEC_BACKEND.md inteiro e o painel-frontend.html (principalmente os blocos
"MODELO 2027", "PAUSA LETIVA, FASE, HEALTH SCORE", "ROTINAS AUTOMÁTICAS" e "HUBSPOT").

Vamos construir o back end em etapas, seguindo a seção 12. Comece pela etapa 1:
- crie o projeto Node 20 + TypeScript com Fastify, Prisma (PostgreSQL), Zod, pg-boss e Vitest;
- escreva o schema Prisma da seção 3;
- porte as regras para /src/domain como funções puras que recebem "hoje" como parâmetro
  (datas, prazos, pausa, críticos, health, rotinas e o algoritmo do motor da seção 6.1,
  já com a correção do bug da rotina "saida");
- escreva os testes da seção 11, itens 1 a 8, e rode até passarem.

Antes de começar, liste as decisões da seção 13 que afetam a etapa 1 e siga os padrões
sugeridos se eu não responder. Ao final de cada etapa, pare, resuma o que foi feito e
espere eu aprovar a próxima.
```

Sugestão: depois da etapa 1, peça ao Claude Code para criar um `CLAUDE.md` com os comandos do projeto (rodar, testar, migrar) e as regras de ouro: `/domain` sem I/O, "hoje" sempre em America/Sao_Paulo, e textos das tarefas iguais aos do documento de processos.
