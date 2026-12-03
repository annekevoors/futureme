-- CreateEnum
CREATE TYPE "Origem" AS ENUM ('hubspot', 'manual');

-- CreateEnum
CREATE TYPE "MotivoManual" AS ENUM ('piloto', 'cortesia', 'teste');

-- CreateEnum
CREATE TYPE "Fase" AS ENUM ('Implantação', 'Adoção', 'Acompanhamento', 'Conclusão e renovação');

-- CreateEnum
CREATE TYPE "PontoFocalStatus" AS ENUM ('Ativo', 'Em troca', 'Saiu, sem substituto');

-- CreateEnum
CREATE TYPE "EtapaImplantacao" AS ENUM ('passagem', 'ambSol', 'ambLib', 'boasVindas', 'kickoff', 'treinamento', 'cadastro', 'primeiraAula', 'kickoffAgendado');

-- CreateEnum
CREATE TYPE "PapelPessoa" AS ENUM ('decisor', 'ponto_focal', 'usuario');

-- CreateEnum
CREATE TYPE "Organizacao" AS ENUM ('Bimestral', 'Trimestral');

-- CreateEnum
CREATE TYPE "Plantao" AS ENUM ('Bimestral', 'Trimestral', 'Conforme a necessidade');

-- CreateEnum
CREATE TYPE "FonteUso" AS ENUM ('manual', 'importacao', 'api');

-- CreateEnum
CREATE TYPE "TipoPesquisa" AS ENUM ('CSAT', 'NPS');

-- CreateEnum
CREATE TYPE "StatusRenovacao" AS ENUM ('Em aberto', 'Proposta enviada', 'Em fechamento', 'Em assinatura', 'Renovado', 'Não renovado');

-- CreateEnum
CREATE TYPE "MotivoSaida" AS ENUM ('Preço', 'Baixo uso', 'Troca de gestão', 'Orçamento', 'Concorrente', 'Outro');

-- CreateEnum
CREATE TYPE "TipoInteracao" AS ENUM ('Contato', 'Kickoff', 'Treinamento', 'Plantão de dúvidas', 'Reunião de resultados', 'Negociação', 'Conversa de saída', 'Outro');

-- CreateEnum
CREATE TYPE "StatusAmbiente" AS ENUM ('Solicitado', 'Em criação', 'Liberado');

-- CreateEnum
CREATE TYPE "OrigemTarefa" AS ENUM ('auto', 'manual');

-- CreateEnum
CREATE TYPE "Responsavel" AS ENUM ('CS', 'Comercial', 'Tecnologia', 'Escola + CS');

-- CreateEnum
CREATE TYPE "StatusTarefa" AS ENUM ('aberta', 'feita', 'dispensada', 'resolvida');

-- CreateEnum
CREATE TYPE "StatusHealth" AS ENUM ('Saudável', 'Atenção', 'Em risco');

-- CreateEnum
CREATE TYPE "PapelUsuario" AS ENUM ('admin', 'cs', 'leitura');

-- CreateTable
CREATE TABLE "escola" (
    "id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "origem" "Origem" NOT NULL,
    "motivo_manual" "MotivoManual",
    "data_assinatura" DATE,
    "cs_responsavel_id" UUID,
    "vendedor" TEXT,
    "acv" DECIMAL(14,2),
    "plano" TEXT,
    "series" TEXT,
    "alunos_contratados" INTEGER,
    "fase" "Fase" NOT NULL DEFAULT 'Implantação',
    "fase_desde" DATE,
    "objetivos" TEXT,
    "passagem_texto" TEXT,
    "ponto_focal_status" "PontoFocalStatus",
    "troca_em" DATE,
    "chamado_recorrente" BOOLEAN NOT NULL DEFAULT false,
    "adocao_ok" BOOLEAN NOT NULL DEFAULT false,
    "expansao" TEXT,
    "excluida_em" TIMESTAMPTZ,
    "criada_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizada_em" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "escola_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "escola_hubspot" (
    "id" UUID NOT NULL,
    "escola_id" UUID NOT NULL,
    "deal_id" TEXT NOT NULL,
    "pipeline_id" TEXT NOT NULL,
    "etapa_id" TEXT,
    "nome_negocio" TEXT,
    "eh_principal" BOOLEAN NOT NULL DEFAULT false,
    "company_id" TEXT,
    "atualizado_no_hubspot" TIMESTAMPTZ,
    "sincronizado_em" TIMESTAMPTZ,

    CONSTRAINT "escola_hubspot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "etapa_implantacao" (
    "escola_id" UUID NOT NULL,
    "etapa" "EtapaImplantacao" NOT NULL,
    "feita_em" DATE NOT NULL,
    "feita_por" TEXT,

    CONSTRAINT "etapa_implantacao_pkey" PRIMARY KEY ("escola_id","etapa")
);

-- CreateTable
CREATE TABLE "pessoa" (
    "id" UUID NOT NULL,
    "escola_id" UUID NOT NULL,
    "papel" "PapelPessoa" NOT NULL,
    "nome" TEXT,
    "contato" TEXT,
    "hubspot_contact_id" TEXT,

    CONSTRAINT "pessoa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendario" (
    "escola_id" UUID NOT NULL,
    "inicio_aulas" DATE,
    "primeira_aula_agendada" DATE,
    "decisao_parceiros" DATE,
    "fim_aulas" DATE,
    "organizacao" "Organizacao",
    "plantao" "Plantao",

    CONSTRAINT "calendario_pkey" PRIMARY KEY ("escola_id")
);

-- CreateTable
CREATE TABLE "pausa_letiva" (
    "id" UUID NOT NULL,
    "escola_id" UUID NOT NULL,
    "de" DATE NOT NULL,
    "ate" DATE NOT NULL,
    "descricao" TEXT,

    CONSTRAINT "pausa_letiva_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "uso_semanal" (
    "id" UUID NOT NULL,
    "escola_id" UUID NOT NULL,
    "semana" DATE NOT NULL,
    "acesso_semanal" DECIMAL(5,2),
    "progresso" DECIMAL(5,2),
    "esperado" DECIMAL(5,2),
    "aulas_aplicadas" INTEGER,
    "semanas_sem_acesso" INTEGER,
    "fonte" "FonteUso" NOT NULL DEFAULT 'manual',
    "criado_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uso_semanal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pesquisa" (
    "id" UUID NOT NULL,
    "escola_id" UUID NOT NULL,
    "tipo" "TipoPesquisa" NOT NULL,
    "nota" INTEGER NOT NULL,
    "data" DATE NOT NULL,
    "papel_respondente" TEXT,

    CONSTRAINT "pesquisa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "renovacao" (
    "id" UUID NOT NULL,
    "escola_id" UUID NOT NULL,
    "vencimento" DATE,
    "status" "StatusRenovacao" NOT NULL DEFAULT 'Em aberto',
    "novo_acv" DECIMAL(14,2),
    "criada_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "renovacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saida" (
    "escola_id" UUID NOT NULL,
    "motivo" "MotivoSaida",
    "em" DATE,
    "conversa" BOOLEAN NOT NULL DEFAULT false,
    "obs" TEXT,

    CONSTRAINT "saida_pkey" PRIMARY KEY ("escola_id")
);

-- CreateTable
CREATE TABLE "interacao" (
    "id" UUID NOT NULL,
    "escola_id" UUID NOT NULL,
    "data" DATE NOT NULL,
    "tipo" "TipoInteracao" NOT NULL,
    "com" TEXT,
    "resumo" TEXT,
    "por_usuario_id" UUID,
    "criada_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "solicitacao_ambiente" (
    "id" UUID NOT NULL,
    "escola_id" UUID NOT NULL,
    "hubspot_ticket_id" TEXT,
    "status" "StatusAmbiente" NOT NULL DEFAULT 'Solicitado',
    "solicitado_em" DATE NOT NULL,
    "liberado_em" DATE,
    "dados" JSONB,

    CONSTRAINT "solicitacao_ambiente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "health_historico" (
    "escola_id" UUID NOT NULL,
    "data" DATE NOT NULL,
    "score" INTEGER,
    "status" "StatusHealth",
    "cobertura" DECIMAL(4,3) NOT NULL,
    "criticos" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "health_historico_pkey" PRIMARY KEY ("escola_id","data")
);

-- CreateTable
CREATE TABLE "tarefa" (
    "id" UUID NOT NULL,
    "chave" TEXT,
    "origem" "OrigemTarefa" NOT NULL,
    "regra" TEXT,
    "escola_id" UUID,
    "titulo" TEXT NOT NULL,
    "porque" TEXT,
    "responsavel" "Responsavel" NOT NULL DEFAULT 'CS',
    "prazo" DATE NOT NULL,
    "status" "StatusTarefa" NOT NULL DEFAULT 'aberta',
    "adiada" INTEGER NOT NULL DEFAULT 0,
    "feita_em" DATE,
    "feita_por" TEXT,
    "resolvida_em" DATE,
    "criada_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tarefa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "config" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "valor" JSONB NOT NULL,
    "atualizada" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "execucao_motor" (
    "id" UUID NOT NULL,
    "em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "por" TEXT NOT NULL,
    "escopo" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "novas" INTEGER NOT NULL DEFAULT 0,
    "resolvidas" INTEGER NOT NULL DEFAULT 0,
    "reabertas" INTEGER NOT NULL DEFAULT 0,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "duracao_ms" INTEGER NOT NULL DEFAULT 0,
    "erros" JSONB,

    CONSTRAINT "execucao_motor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usuario" (
    "id" UUID NOT NULL,
    "nome" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "papel" "PapelUsuario" NOT NULL DEFAULT 'cs',
    "hubspot_owner_id" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auditoria" (
    "id" BIGSERIAL NOT NULL,
    "quem" TEXT NOT NULL,
    "quando" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tabela" TEXT NOT NULL,
    "registro" TEXT NOT NULL,
    "antes" JSONB,
    "depois" JSONB,

    CONSTRAINT "auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feriado" (
    "data" DATE NOT NULL,
    "descricao" TEXT NOT NULL,

    CONSTRAINT "feriado_pkey" PRIMARY KEY ("data")
);

-- CreateIndex
CREATE INDEX "escola_fase_idx" ON "escola"("fase");

-- CreateIndex
CREATE INDEX "escola_cs_responsavel_id_idx" ON "escola"("cs_responsavel_id");

-- CreateIndex
CREATE UNIQUE INDEX "escola_hubspot_deal_id_key" ON "escola_hubspot"("deal_id");

-- CreateIndex
CREATE INDEX "escola_hubspot_escola_id_idx" ON "escola_hubspot"("escola_id");

-- CreateIndex
CREATE INDEX "escola_hubspot_company_id_idx" ON "escola_hubspot"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "pessoa_escola_id_papel_key" ON "pessoa"("escola_id", "papel");

-- CreateIndex
CREATE INDEX "pausa_letiva_escola_id_idx" ON "pausa_letiva"("escola_id");

-- CreateIndex
CREATE UNIQUE INDEX "uso_semanal_escola_id_semana_key" ON "uso_semanal"("escola_id", "semana");

-- CreateIndex
CREATE INDEX "pesquisa_escola_id_tipo_data_idx" ON "pesquisa"("escola_id", "tipo", "data");

-- CreateIndex
CREATE INDEX "renovacao_escola_id_idx" ON "renovacao"("escola_id");

-- CreateIndex
CREATE INDEX "interacao_escola_id_data_idx" ON "interacao"("escola_id", "data");

-- CreateIndex
CREATE UNIQUE INDEX "solicitacao_ambiente_hubspot_ticket_id_key" ON "solicitacao_ambiente"("hubspot_ticket_id");

-- CreateIndex
CREATE INDEX "solicitacao_ambiente_escola_id_idx" ON "solicitacao_ambiente"("escola_id");

-- CreateIndex
CREATE UNIQUE INDEX "tarefa_chave_key" ON "tarefa"("chave");

-- CreateIndex
CREATE INDEX "tarefa_status_prazo_idx" ON "tarefa"("status", "prazo");

-- CreateIndex
CREATE INDEX "tarefa_escola_id_idx" ON "tarefa"("escola_id");

-- CreateIndex
CREATE INDEX "execucao_motor_em_idx" ON "execucao_motor"("em");

-- CreateIndex
CREATE UNIQUE INDEX "usuario_email_key" ON "usuario"("email");

-- CreateIndex
CREATE UNIQUE INDEX "usuario_hubspot_owner_id_key" ON "usuario"("hubspot_owner_id");

-- CreateIndex
CREATE INDEX "auditoria_tabela_registro_idx" ON "auditoria"("tabela", "registro");

-- CreateIndex
CREATE INDEX "auditoria_quando_idx" ON "auditoria"("quando");

-- AddForeignKey
ALTER TABLE "escola" ADD CONSTRAINT "escola_cs_responsavel_id_fkey" FOREIGN KEY ("cs_responsavel_id") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "escola_hubspot" ADD CONSTRAINT "escola_hubspot_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "etapa_implantacao" ADD CONSTRAINT "etapa_implantacao_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pessoa" ADD CONSTRAINT "pessoa_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendario" ADD CONSTRAINT "calendario_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pausa_letiva" ADD CONSTRAINT "pausa_letiva_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uso_semanal" ADD CONSTRAINT "uso_semanal_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pesquisa" ADD CONSTRAINT "pesquisa_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "renovacao" ADD CONSTRAINT "renovacao_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saida" ADD CONSTRAINT "saida_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interacao" ADD CONSTRAINT "interacao_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interacao" ADD CONSTRAINT "interacao_por_usuario_id_fkey" FOREIGN KEY ("por_usuario_id") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitacao_ambiente" ADD CONSTRAINT "solicitacao_ambiente_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_historico" ADD CONSTRAINT "health_historico_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tarefa" ADD CONSTRAINT "tarefa_escola_id_fkey" FOREIGN KEY ("escola_id") REFERENCES "escola"("id") ON DELETE SET NULL ON UPDATE CASCADE;
