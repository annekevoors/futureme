import { CONFIG_PADRAO, type Config, type Ctx, type Data } from "./modelo.js";
import { conjuntoFeriados, type OpcoesFeriados } from "./feriados.js";
import { hojeSaoPaulo } from "./datas.js";

type ConfigParcial = Partial<Omit<Config, "pesos" | "faixas">> & {
  pesos?: Partial<Config["pesos"]>;
  faixas?: Partial<Config["faixas"]>;
};

/** Junta a configuração gravada com o padrão da seção 4.1. */
export function mesclarConfig(c?: ConfigParcial | null): Config {
  return {
    ...CONFIG_PADRAO,
    ...(c ?? {}),
    pesos: { ...CONFIG_PADRAO.pesos, ...(c?.pesos ?? {}) },
    faixas: { ...CONFIG_PADRAO.faixas, ...(c?.faixas ?? {}) },
    rotinas: { ...(c?.rotinas ?? {}) },
  };
}

export interface OpcoesCtx extends OpcoesFeriados {
  /** "Hoje" em AAAA-MM-DD. Se omitido, usa o relógio em America/Sao_Paulo (só fora do domínio). */
  hoje?: Data;
  config?: ConfigParcial | null;
  /** Feriados extras (ex.: tabela `feriado`). */
  feriadosExtras?: Data[];
}

/** Monta o contexto com os feriados de um ano antes até dois anos depois de "hoje". */
export function criarCtx(op: OpcoesCtx = {}): Ctx {
  const hoje = op.hoje ?? hojeSaoPaulo();
  const ano = Number(hoje.slice(0, 4));
  return {
    hoje,
    config: mesclarConfig(op.config),
    feriados: conjuntoFeriados(ano - 1, ano + 2, op.feriadosExtras, op),
  };
}
