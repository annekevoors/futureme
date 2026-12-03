import { mesclarConfig, ROTINAS, type Config as ConfigDominio } from "../domain/index.js";
import type { Prisma } from "../db/generated/client.js";
import { statusHubspot } from "./hubspot.js";
import { auditar, lerConfigDominio, type Ator, type Deps } from "./base.js";

export interface ConfigDoc extends ConfigDominio {
  /** Nomes do time de CS (usuários ativos com papel cs ou admin), para os seletores do painel. */
  equipe: string[];
  hubspot: { ultimaSync: string | null; negocios: number | null };
}

export async function lerConfig(d: Deps): Promise<ConfigDoc> {
  const [config, equipe, sync] = await Promise.all([
    lerConfigDominio(d.db),
    d.db.usuario.findMany({ where: { ativo: true, papel: { in: ["cs", "admin"] } }, select: { nome: true }, orderBy: { nome: "asc" } }),
    statusHubspot(d),
  ]);
  return { ...config, equipe: equipe.map((u) => u.nome), hubspot: { ultimaSync: sync.ultimaSync, negocios: sync.negocios } };
}

type PatchConfig = Partial<Omit<ConfigDominio, "pesos" | "faixas">> & {
  pesos?: Partial<ConfigDominio["pesos"]>;
  faixas?: Partial<ConfigDominio["faixas"]>;
};

export async function salvarConfig(d: Deps, ator: Ator, p: PatchConfig): Promise<ConfigDoc> {
  await d.db.$transaction(async (tx) => {
    const antes = await lerConfigDominio(tx);
    const depois = mesclarConfig({
      ...antes,
      ...p,
      pesos: { ...antes.pesos, ...p.pesos },
      faixas: { ...antes.faixas, ...p.faixas },
      rotinas: { ...antes.rotinas, ...p.rotinas },
    });
    const valor = depois as unknown as Prisma.InputJsonValue;
    await tx.config.upsert({ where: { id: "main" }, create: { id: "main", valor }, update: { valor } });
    await auditar(tx, ator, "config", "main", { ...antes }, { ...depois });
  });
  d.eventos.emitir("config", "main");
  d.agendarMotor(null);
  return lerConfig(d);
}

export interface RotinaDoc {
  id: string;
  grupo: string;
  pri: number;
  nome: string;
  gatilho: string;
  acao: string;
  prazo: string;
  impl: boolean;
  semImpl: boolean;
  pausa: boolean;
  ativa: boolean;
  abertas: number;
}

export async function listarRotinas(d: Deps): Promise<RotinaDoc[]> {
  const config = await lerConfigDominio(d.db);
  const contagem = await d.db.tarefa.groupBy({
    by: ["regra"],
    where: { status: "aberta", origem: "auto", escola: { excluidaEm: null } },
    _count: { _all: true },
  });
  const abertas = new Map(contagem.map((c) => [c.regra, c._count._all]));
  return ROTINAS.map((r) => ({
    id: r.id,
    grupo: r.grupo,
    pri: r.pri,
    nome: r.nome,
    gatilho: r.gatilho,
    acao: r.acao,
    prazo: r.prazo,
    impl: !!r.impl,
    semImpl: !!r.semImpl,
    pausa: !!r.pausa,
    ativa: config.rotinas[r.id]?.ativa !== false,
    abertas: abertas.get(r.id) ?? 0,
  }));
}
