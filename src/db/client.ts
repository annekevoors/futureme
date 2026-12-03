import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.js";

export type Db = PrismaClient;
/** Cliente dentro de uma transação interativa. */
export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export function criarDb(url: string): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
