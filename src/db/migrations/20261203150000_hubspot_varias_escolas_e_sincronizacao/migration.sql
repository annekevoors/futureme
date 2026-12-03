-- DropIndex
DROP INDEX "escola_hubspot_deal_id_key";

-- DropIndex
DROP INDEX "escola_hubspot_escola_id_idx";

-- CreateTable
CREATE TABLE "sincronizacao_hubspot" (
    "id" UUID NOT NULL,
    "inicio" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fim" TIMESTAMPTZ,
    "tipo" TEXT NOT NULL,
    "por" TEXT NOT NULL,
    "desde" TIMESTAMPTZ,
    "lidos" INTEGER NOT NULL DEFAULT 0,
    "novas" INTEGER NOT NULL DEFAULT 0,
    "atualizadas" INTEGER NOT NULL DEFAULT 0,
    "ok" BOOLEAN NOT NULL DEFAULT false,
    "erros" JSONB,

    CONSTRAINT "sincronizacao_hubspot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sincronizacao_hubspot_inicio_idx" ON "sincronizacao_hubspot"("inicio");

-- CreateIndex
CREATE INDEX "escola_hubspot_deal_id_idx" ON "escola_hubspot"("deal_id");

-- CreateIndex
CREATE UNIQUE INDEX "escola_hubspot_escola_id_deal_id_key" ON "escola_hubspot"("escola_id", "deal_id");

