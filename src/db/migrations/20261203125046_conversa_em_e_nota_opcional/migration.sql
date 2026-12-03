/*
  Warnings:

  - You are about to drop the column `conversa` on the `saida` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "pesquisa" ALTER COLUMN "nota" DROP NOT NULL;

-- AlterTable
ALTER TABLE "saida" DROP COLUMN "conversa",
ADD COLUMN     "conversa_em" DATE;
