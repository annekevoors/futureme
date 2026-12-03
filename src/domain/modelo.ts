/**
 * Constantes e tipos do modelo 2027 (ESPEC_BACKEND.md, seção 4).
 *
 * O domínio trabalha com o "agregado" da escola: um objeto único, no mesmo formato do
 * documento do front end atual, montado pelos repositórios a partir das tabelas.
 * Os textos dos enums são os mesmos que aparecem no painel.
 */

export const FASES = ["Implantação", "Adoção", "Acompanhamento", "Conclusão e renovação"] as const;
export type Fase = (typeof FASES)[number];

export type Responsavel = "CS" | "Comercial" | "Tecnologia" | "Escola + CS";

export const ETAPAS = [
  { k: "passagem", n: "Passagem do Comercial", resp: "Comercial", d: "Ficha de passagem registrada e CS avisado" },
  { k: "ambSol", n: "Ambiente solicitado", resp: "CS", d: "Pedido pelo formulário único" },
  { k: "ambLib", n: "Ambiente liberado", resp: "Tecnologia", d: "Ambiente criado e código gerado" },
  { k: "boasVindas", n: "Boas-vindas", resp: "CS", d: "E-mail com link de agendamento" },
  { k: "kickoff", n: "Kickoff", resp: "CS", d: "Pessoas-chave, objetivos, calendário e primeira aula agendada" },
  { k: "treinamento", n: "Treinamento", resp: "CS", d: "Professores responsáveis treinados" },
  { k: "cadastro", n: "Cadastro pronto", resp: "Escola + CS", d: "100% dos professores e 70% dos alunos" },
  { k: "primeiraAula", n: "Primeira aula", resp: "CS", d: "Aula acompanhada pelo CS" },
] as const satisfies readonly { k: string; n: string; resp: Responsavel; d: string }[];
export type Etapa = (typeof ETAPAS)[number]["k"];
/** Etapas mais o marco auxiliar `kickoffAgendado` (não é etapa, mas mora junto). */
export type MarcoImpl = Etapa | "kickoffAgendado";

export const PAPEIS = ["Decisor", "Ponto focal", "Professores", "Outro"] as const;
export const TIPOS_INTERACAO = [
  "Contato",
  "Kickoff",
  "Treinamento",
  "Plantão de dúvidas",
  "Reunião de resultados",
  "Negociação",
  "Conversa de saída",
  "Outro",
] as const;
export type TipoInteracao = (typeof TIPOS_INTERACAO)[number];

export const STATUS_RENOVACAO = [
  "Em aberto",
  "Proposta enviada",
  "Em fechamento",
  "Em assinatura",
  "Renovado",
  "Não renovado",
] as const;
export type StatusRenovacao = (typeof STATUS_RENOVACAO)[number];

export const MOTIVOS_SAIDA = ["Preço", "Baixo uso", "Troca de gestão", "Orçamento", "Concorrente", "Outro"] as const;
export type MotivoSaida = (typeof MOTIVOS_SAIDA)[number];

export const PONTO_FOCAL_STATUS = ["Ativo", "Em troca", "Saiu, sem substituto"] as const;
export type PontoFocalStatus = (typeof PONTO_FOCAL_STATUS)[number];

export type StatusHealth = "Saudável" | "Atenção" | "Em risco";

/** Datas de calendário sempre como texto AAAA-MM-DD. */
export type Data = string;

export interface Config {
  pesos: { uso: number; progresso: number; relac: number; nps: number; csat: number };
  faixas: { saudavel: number; atencao: number };
  prazoCadastro: number;
  adocaoSemanas: number;
  rotinas: Record<string, { ativa?: boolean }>;
}

export const CONFIG_PADRAO: Config = {
  pesos: { uso: 40, progresso: 30, relac: 15, nps: 10, csat: 5 },
  faixas: { saudavel: 70, atencao: 40 },
  prazoCadastro: 30,
  adocaoSemanas: 8,
  rotinas: {},
};

export interface PessoaInfo {
  nome?: string | null;
  contato?: string | null;
}

export interface Pausa {
  de?: Data | null;
  ate?: Data | null;
  descricao?: string | null;
}

export interface Uso {
  acessoSemanal?: number | null;
  progresso?: number | null;
  esperado?: number | null;
  aulasAplicadas?: number | null;
  semanasSemAcesso?: number | null;
}

export interface InteracaoResumo {
  data: Data;
  tipo?: TipoInteracao | string | null;
}

/**
 * Agregado da escola usado por todas as regras. Quase tudo é opcional para que dados
 * incompletos (e os testes) funcionem como no front end.
 */
export interface EscolaAgg {
  id: string;
  nome?: string;
  dataAssinatura?: Data | null;
  fase?: Fase | string | null;
  faseDesde?: Data | null;
  impl?: Partial<Record<MarcoImpl, Data | null>>;
  pessoas?: { decisor?: PessoaInfo; pontoFocal?: PessoaInfo; usuarios?: PessoaInfo };
  pontoFocalStatus?: PontoFocalStatus | null;
  trocaEm?: Data | null;
  calendario?: {
    inicioAulas?: Data | null;
    primeiraAulaAgendada?: Data | null;
    decisaoParceiros?: Data | null;
    fimAulas?: Data | null;
    organizacao?: "Bimestral" | "Trimestral" | null;
    plantao?: "Bimestral" | "Trimestral" | "Conforme a necessidade" | null;
  };
  pausas?: Pausa[];
  /** Registro de uso mais recente. */
  uso?: Uso;
  chamadoRecorrente?: boolean;
  adocaoOk?: boolean;
  /** CSAT mais recente (1 a 5). */
  csat?: { nota: number | null; data?: Data | null } | null;
  /** NPS mais recente (0 a 10). */
  nps?: { nota: number | null; data?: Data | null; papel?: string | null } | null;
  renovacao?: { vencimento?: Data | null; status?: StatusRenovacao | null; novoAcv?: number | null; acvAdicional?: number | null } | null;
  saida?: { motivo?: MotivoSaida | null; em?: Data | null; conversaEm?: Data | null; obs?: string | null } | null;
  /** Interações da escola (qualquer ordem). */
  interacoes?: InteracaoResumo[];
}

/**
 * Contexto de avaliação: "hoje" (em America/Sao_Paulo), a configuração e os feriados.
 * Toda regra recebe o contexto em vez de ler o relógio ou o banco.
 */
export interface Ctx {
  hoje: Data;
  config: Config;
  feriados: ReadonlySet<Data>;
}
