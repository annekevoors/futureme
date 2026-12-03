import { EventEmitter } from "node:events";
import type { Config } from "../config.js";
import type { Db, Tx } from "../db/client.js";
import type { ClienteHubspot } from "../integrations/hubspot.js";
import type { Prisma } from "../db/generated/client.js";
import { dataTexto } from "../db/mapeamento.js";
import { CONFIG_PADRAO, criarCtx, hojeSaoPaulo, mesclarConfig, type Config as ConfigDominio, type Ctx } from "../domain/index.js";

/** Erro com status HTTP, devolvido como { erro } pela API. */
export class ErroApi extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Evento {
  tipo: "mudanca";
  tabela: "escolas" | "tarefas" | "interacoes" | "config" | "execucoes" | "usuarios";
  id: string | null;
}

/** Barramento de eventos em memória para o SSE (uma instância do servidor). */
export class Eventos extends EventEmitter {
  emitir(tabela: Evento["tabela"], id: string | null = null) {
    this.emit("evento", { tipo: "mudanca", tabela, id } satisfies Evento);
  }
}

/** Quem está agindo: usuário logado ou um processo do sistema. */
export interface Ator {
  id: string | null;
  nome: string;
  papel: "admin" | "cs" | "leitura" | "sistema";
}

export const SISTEMA: Ator = { id: null, nome: "sistema", papel: "sistema" };

export interface Deps {
  db: Db;
  cfg: Config;
  eventos: Eventos;
  /** Relógio injetável (testes). */
  agora: () => Date;
  /** Chamado depois de escritas que mudam dados de escolas (null = todas). */
  agendarMotor: (escolaId: string | null) => void;
  /** Cliente do HubSpot (só leitura); null quando HUBSPOT_TOKEN não está definido. */
  hubspot?: ClienteHubspot | null;
  /** Põe na fila os negócios avisados pelo webhook do HubSpot. */
  agendarHubspot?: (dealIds: string[]) => void;
}

export const hoje = (d: Deps) => hojeSaoPaulo(d.agora());

export async function lerConfigDominio(db: Db | Tx): Promise<ConfigDominio> {
  const row = await db.config.findUnique({ where: { id: "main" } });
  return mesclarConfig((row?.valor as Partial<ConfigDominio> | undefined) ?? CONFIG_PADRAO);
}

/** Contexto das regras: hoje (São Paulo), configuração gravada e feriados (nacionais + tabela). */
export async function ctxAtual(d: Deps, db: Db | Tx = d.db): Promise<Ctx> {
  const [config, extras] = await Promise.all([lerConfigDominio(db), db.feriado.findMany({ select: { data: true } })]);
  return criarCtx({ hoje: hoje(d), config, feriadosExtras: extras.map((f) => dataTexto(f.data)!) });
}

const json = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));

/** Grava uma linha de auditoria; com antes e depois, guarda só as chaves que mudaram. */
export async function auditar(
  tx: Db | Tx,
  ator: Ator,
  tabela: string,
  registro: string,
  antes: Record<string, unknown> | null,
  depois: Record<string, unknown> | null,
) {
  let a = antes;
  let b = depois;
  if (antes && depois) {
    a = {};
    b = {};
    for (const k of new Set([...Object.keys(antes), ...Object.keys(depois)])) {
      if (JSON.stringify(antes[k]) !== JSON.stringify(depois[k])) {
        a[k] = antes[k];
        b[k] = depois[k];
      }
    }
    if (!Object.keys(b).length) return;
  }
  await tx.auditoria.create({
    data: { quem: ator.id ?? ator.nome, tabela, registro, antes: json(a) ?? undefined, depois: json(b) ?? undefined },
  });
}
