/**
 * Tradução entre os enums do Prisma (identificadores ASCII) e os textos do painel/domínio,
 * e entre datas do banco (Date em UTC) e texto AAAA-MM-DD.
 */
import type { Prisma } from "./generated/client.js";
import type * as E from "./generated/enums.js";

function par<K extends string, V extends string>(m: Record<K, V>) {
  const inv = Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k])) as Record<V, K>;
  return {
    paraTexto: (k: K | null | undefined): V | null => (k == null ? null : m[k]),
    paraEnum: (v: string | null | undefined): K | null => (v == null || v === "" ? null : (inv[v as V] ?? null)),
    textos: Object.values(m) as V[],
  };
}

export const FASE = par<E.Fase, string>({
  implantacao: "Implantação",
  adocao: "Adoção",
  acompanhamento: "Acompanhamento",
  conclusao: "Conclusão e renovação",
});

export const PONTO_FOCAL = par<E.PontoFocalStatus, string>({ ativo: "Ativo", em_troca: "Em troca", saiu: "Saiu, sem substituto" });

export const ORGANIZACAO = par<E.Organizacao, string>({ bimestral: "Bimestral", trimestral: "Trimestral" });
export const PLANTAO = par<E.Plantao, string>({ bimestral: "Bimestral", trimestral: "Trimestral", conforme: "Conforme a necessidade" });

export const STATUS_RENOVACAO = par<E.StatusRenovacao, string>({
  em_aberto: "Em aberto",
  proposta_enviada: "Proposta enviada",
  em_fechamento: "Em fechamento",
  em_assinatura: "Em assinatura",
  renovado: "Renovado",
  nao_renovado: "Não renovado",
});

export const MOTIVO_SAIDA = par<E.MotivoSaida, string>({
  preco: "Preço",
  baixo_uso: "Baixo uso",
  troca_gestao: "Troca de gestão",
  orcamento: "Orçamento",
  concorrente: "Concorrente",
  outro: "Outro",
});

export const TIPO_INTERACAO = par<E.TipoInteracao, string>({
  contato: "Contato",
  kickoff: "Kickoff",
  treinamento: "Treinamento",
  plantao: "Plantão de dúvidas",
  resultados: "Reunião de resultados",
  negociacao: "Negociação",
  conversa_saida: "Conversa de saída",
  outro: "Outro",
});

export const RESPONSAVEL = par<E.Responsavel, string>({ cs: "CS", comercial: "Comercial", tecnologia: "Tecnologia", escola_cs: "Escola + CS" });

export const STATUS_HEALTH = par<E.StatusHealth, string>({ saudavel: "Saudável", atencao: "Atenção", em_risco: "Em risco" });

/** Papel da pessoa: chave do documento do painel ↔ enum. */
export const PAPEL_PESSOA = {
  decisor: "decisor",
  pontoFocal: "ponto_focal",
  usuarios: "usuario",
} as const satisfies Record<string, E.PapelPessoa>;
export type ChavePessoa = keyof typeof PAPEL_PESSOA;
export const CHAVE_PESSOA = Object.fromEntries(Object.entries(PAPEL_PESSOA).map(([k, v]) => [v, k])) as Record<E.PapelPessoa, ChavePessoa>;

// ---------------------------------------------------------------- datas e números

/** Date do banco (meia-noite UTC) → AAAA-MM-DD. */
export const dataTexto = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null);
/** AAAA-MM-DD → Date para colunas @db.Date. */
export const dataBanco = (s: string | null | undefined): Date | null => (s ? new Date(`${s.slice(0, 10)}T00:00:00.000Z`) : null);
export const numero = (v: Prisma.Decimal | number | null | undefined): number | null => (v == null ? null : Number(v));
