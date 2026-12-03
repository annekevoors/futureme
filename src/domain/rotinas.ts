/**
 * Rotinas automáticas (seção 6.2). Cada rotina devolve as tarefas que a situação da
 * escola pede agora; o motor grava as novas e resolve as que deixaram de valer.
 * Os textos são os mesmos de `const ROTINAS=` no front end.
 */
import type { Ctx, Data, EscolaAgg, Responsavel } from "./modelo.js";
import { addD, bizAdd, days, fmt } from "./datas.js";
import { fase, prazoEtapa } from "./escola.js";
import { health, ultimaInteracao } from "./health.js";

/** Tarefa que uma rotina quer ver aberta. */
export interface TarefaRotina {
  /** Complemento da chave. */
  c: string;
  /** Título. */
  t: string;
  /** "Porquê". */
  w: string;
  /** Prazo (null = hoje). */
  p: Data | null;
  /** Responsável. */
  r: Responsavel;
  /** Mantém o prazo original quando a tarefa é reaberta. */
  fixo?: boolean;
}

export type GrupoRotina = "Implantação" | "Pesquisas" | "Adoção" | "Health Score" | "Acompanhamento" | "Renovação";

export interface Rotina {
  id: string;
  grupo: GrupoRotina;
  /** Prioridade (1 = mais alta), como no front end. */
  pri: 1 | 2 | 3;
  nome: string;
  gatilho: string;
  acao: string;
  prazo: string;
  /** Só para escolas em Implantação. */
  impl?: boolean;
  /** Nunca para escolas em Implantação. */
  semImpl?: boolean;
  /** Não roda durante a pausa letiva. */
  pausa?: boolean;
  run: (e: EscolaAgg, ctx: Ctx) => TarefaRotina[];
}

const mes = (ctx: Ctx) => ctx.hoje.slice(0, 7);
const temNota = (n: number | null | undefined) => n != null && !Number.isNaN(Number(n));

export const ROTINAS: Rotina[] = [
  {
    id: "passagem",
    grupo: "Implantação",
    impl: true,
    pri: 1,
    nome: "Ficha de passagem do Comercial",
    gatilho: "Contrato assinado sem ficha de passagem",
    acao: "Registrar a ficha de passagem e avisar o CS",
    prazo: "1 dia útil após a assinatura",
    run: (e, ctx) =>
      !e.impl?.passagem && e.dataAssinatura
        ? [
            {
              c: "",
              t: "Registrar a ficha de passagem e avisar o CS",
              w: `Contrato assinado em ${fmt(e.dataAssinatura)}.`,
              p: prazoEtapa(e, "passagem", ctx),
              r: "Comercial",
            },
          ]
        : [],
  },
  {
    id: "ambiente",
    grupo: "Implantação",
    impl: true,
    pri: 1,
    nome: "Solicitação e liberação do ambiente",
    gatilho: "Passagem feita e ambiente pendente",
    acao: "Solicitar pelo formulário único (CS) e liberar (Tecnologia)",
    prazo: "1 dia útil para solicitar, 3 dias úteis para liberar",
    run: (e, ctx) => {
      const im = e.impl ?? {};
      if (im.passagem && !im.ambSol)
        return [
          {
            c: "sol",
            t: "Solicitar o ambiente pelo formulário único",
            w: `Passagem registrada em ${fmt(im.passagem)}.`,
            p: prazoEtapa(e, "ambSol", ctx),
            r: "CS",
          },
        ];
      if (im.ambSol && !im.ambLib)
        return [
          {
            c: "lib",
            t: "Cobrar a liberação do ambiente com a Tecnologia",
            w: `Solicitado em ${fmt(im.ambSol)}.`,
            p: prazoEtapa(e, "ambLib", ctx),
            r: "Tecnologia",
          },
        ];
      return [];
    },
  },
  {
    id: "boasvindas",
    grupo: "Implantação",
    impl: true,
    pri: 1,
    nome: "E-mail de boas-vindas e alerta de falta de agendamento",
    gatilho: "Ambiente liberado; depois, kickoff sem agendamento",
    acao: "Enviar boas-vindas com link de agendamento; ligar se não houver agendamento",
    prazo: "Dia seguinte à liberação; ligação 2 dias úteis após o e-mail",
    run: (e, ctx) => {
      const im = e.impl ?? {};
      if (im.ambLib && !im.boasVindas)
        return [
          {
            c: "email",
            t: "Enviar o e-mail de boas-vindas com link de agendamento",
            w: `Ambiente liberado em ${fmt(im.ambLib)}.`,
            p: prazoEtapa(e, "boasVindas", ctx),
            r: "CS",
          },
        ];
      if (im.boasVindas && !im.kickoffAgendado && !im.kickoff) {
        const limite = bizAdd(im.boasVindas, 2, ctx.feriados);
        if (ctx.hoje >= limite)
          return [
            {
              c: "ligar",
              t: "Ligar para a escola: kickoff ainda sem agendamento",
              w: `Boas-vindas enviado em ${fmt(im.boasVindas)} e nenhum agendamento em 2 dias úteis.`,
              p: limite,
              r: "CS",
            },
          ];
      }
      return [];
    },
  },
  {
    id: "kickoff",
    grupo: "Implantação",
    impl: true,
    pri: 1,
    nome: "Kickoff com a primeira aula agendada",
    gatilho: "Boas-vindas enviado e kickoff pendente; ou kickoff feito sem data da primeira aula",
    acao: "Realizar o kickoff e sair com a primeira aula agendada",
    prazo: "Até 7 dias após as boas-vindas",
    run: (e, ctx) => {
      const im = e.impl ?? {};
      if (im.boasVindas && !im.kickoff)
        return [
          {
            c: "",
            t: "Realizar o kickoff",
            w: "Pauta: pessoas-chave, objetivos, calendário letivo e agendamento da primeira aula.",
            p: prazoEtapa(e, "kickoff", ctx),
            r: "CS",
          },
        ];
      if (im.kickoff && !e.calendario?.primeiraAulaAgendada)
        return [
          {
            c: "aula",
            t: "Registrar a data da primeira aula combinada no kickoff",
            w: "A escola deve sair do kickoff com a primeira aula agendada.",
            p: im.kickoff,
            r: "CS",
          },
        ];
      return [];
    },
  },
  {
    id: "treinamento",
    grupo: "Implantação",
    impl: true,
    pri: 1,
    nome: "Treinamento dos professores",
    gatilho: "Kickoff feito e treinamento pendente",
    acao: "Treinar os professores responsáveis",
    prazo: "Até 7 dias após o kickoff",
    run: (e, ctx) => {
      const im = e.impl ?? {};
      return im.kickoff && !im.treinamento
        ? [
            {
              c: "",
              t: "Treinar os professores responsáveis",
              w: `Kickoff em ${fmt(im.kickoff)}.`,
              p: prazoEtapa(e, "treinamento", ctx),
              r: "CS",
            },
          ]
        : [];
    },
  },
  {
    id: "cadastro",
    grupo: "Implantação",
    impl: true,
    pri: 1,
    nome: "Cadastro pronto no prazo operacional",
    gatilho: "Cadastro incompleto a 7 dias do prazo de 30 dias ou da primeira aula",
    acao: "Cobrar o cadastro: 100% dos professores e 70% dos alunos",
    prazo: "30 dias corridos após a assinatura, sempre antes da primeira aula",
    run: (e, ctx) => {
      if (e.impl?.cadastro || !e.dataAssinatura) return [];
      const p1 = prazoEtapa(e, "cadastro", ctx)!;
      const p2 = e.calendario?.primeiraAulaAgendada;
      const p = p2 && p2 < p1 ? p2 : p1;
      return ctx.hoje >= addD(p, -7)
        ? [
            {
              c: "",
              t: "Garantir o cadastro de professores e alunos",
              w: `Meta: 100% dos professores responsáveis e 70% dos alunos contratados até ${fmt(p)}.`,
              p,
              r: "Escola + CS",
            },
          ]
        : [];
    },
  },
  {
    id: "primeiraaula",
    grupo: "Implantação",
    impl: true,
    pri: 1,
    nome: "Acompanhamento da primeira aula",
    gatilho: "Primeira aula agendada e não acompanhada",
    acao: "Acompanhar a aula e registrar o marco (a escola passa para Adoção)",
    prazo: "Data da primeira aula",
    run: (e, ctx) => {
      const ag = e.calendario?.primeiraAulaAgendada;
      return ag && !e.impl?.primeiraAula && ctx.hoje >= addD(ag, -3)
        ? [
            {
              c: "",
              t: "Acompanhar a primeira aula",
              w: `Agendada para ${fmt(ag)}. Ao registrar, a escola passa para Adoção.`,
              p: ag,
              r: "CS",
            },
          ]
        : [];
    },
  },
  {
    id: "csat",
    grupo: "Pesquisas",
    pri: 2,
    pausa: true,
    nome: "CSAT após a primeira aula",
    gatilho: "Primeira aula acompanhada e sem CSAT",
    acao: "Enviar o CSAT (uma pergunta, 1 a 5) a professores e ponto focal",
    prazo: "2 dias úteis após a primeira aula",
    run: (e, ctx) => {
      const pa = e.impl?.primeiraAula;
      return pa && (days(pa, ctx.hoje) ?? 0) <= 60 && !temNota(e.csat?.nota)
        ? [
            {
              c: "",
              t: "Enviar o CSAT da primeira aula",
              w: "Respondem os professores e o ponto focal que participaram da aula.",
              p: bizAdd(pa, 2, ctx.feriados),
              r: "CS",
            },
          ]
        : [];
    },
  },
  {
    id: "nps",
    grupo: "Pesquisas",
    pri: 2,
    pausa: true,
    nome: "NPS 3 meses após a primeira aula",
    gatilho: "90 dias da primeira aula e sem NPS",
    acao: "Enviar o NPS ao decisor e ao ponto focal, separado dos professores",
    prazo: "90 dias após a primeira aula",
    run: (e, ctx) => {
      const pa = e.impl?.primeiraAula;
      if (!pa) return [];
      const d = days(pa, ctx.hoje) ?? 0;
      return pa && d >= 83 && d <= 180 && !temNota(e.nps?.nota)
        ? [
            {
              c: "",
              t: "Enviar o NPS de 3 meses",
              w: `Primeira aula em ${fmt(pa)}. Respondem o decisor e o ponto focal.`,
              p: addD(pa, 90),
              r: "CS",
            },
          ]
        : [];
    },
  },
  {
    id: "adocao",
    grupo: "Adoção",
    pri: 1,
    pausa: true,
    nome: "Contatos após as aulas 2, 4 e 6",
    gatilho: "Escola em Adoção atinge a aula 2, 4 ou 6",
    acao: "Contato com o ponto focal sobre o andamento das aulas",
    prazo: "2 dias úteis depois de atingir a aula",
    run: (e, ctx) => {
      if (fase(e) !== "Adoção") return [];
      const a = Number(e.uso?.aulasAplicadas) || 0;
      return [6, 4, 2]
        .filter((n) => a >= n)
        .slice(0, 1)
        .map((n) => ({
          c: `aula${n}`,
          t: `Contato com o ponto focal após a aula ${n}`,
          w: `A escola já aplicou ${a} aulas. Entender como foram e o que travou.`,
          p: bizAdd(ctx.hoje, 2, ctx.feriados),
          r: "CS" as const,
          fixo: true,
        }));
    },
  },
  {
    id: "adocaofim",
    grupo: "Adoção",
    pri: 2,
    nome: "Saída da Adoção",
    gatilho: "4 semanas ou mais em Adoção com o Health Score Saudável; ou 8 semanas sem ficar Saudável",
    acao: "Mover para Acompanhamento, ou tratar como Em risco",
    prazo: "Na semana em que acontecer",
    run: (e, ctx) => {
      if (fase(e) !== "Adoção" || !e.faseDesde) return [];
      const h = health(e, ctx);
      const c = ctx.config;
      const d = days(e.faseDesde, ctx.hoje) ?? 0;
      if (h.status === "Saudável" && d >= 28)
        return [
          {
            c: "ok",
            t: "Confirmar 4 semanas Saudável e mover para Acompanhamento",
            w: `Em Adoção desde ${fmt(e.faseDesde)} e com o Health Score Saudável.`,
            p: bizAdd(ctx.hoje, 3, ctx.feriados),
            r: "CS",
            fixo: true,
          },
        ];
      if (d > 7 * c.adocaoSemanas && h.status !== "Saudável")
        return [
          {
            c: "risco",
            t: "Adoção vencida: escola vai para Em risco",
            w: `Mais de ${c.adocaoSemanas} semanas letivas em Adoção sem ficar Saudável. Montar plano de recuperação.`,
            p: bizAdd(ctx.hoje, 3, ctx.feriados),
            r: "CS",
            fixo: true,
          },
        ];
      return [];
    },
  },
  {
    id: "atencao",
    grupo: "Health Score",
    semImpl: true,
    pri: 2,
    pausa: true,
    nome: "Alerta de Atenção",
    gatilho: "Health Score entre 40 e 69",
    acao: "Contato com o ponto focal e plano de ação registrado",
    prazo: "Até 5 dias úteis",
    run: (e, ctx) => {
      const h = health(e, ctx);
      return h.status === "Atenção"
        ? [
            {
              c: mes(ctx),
              t: "Contato com o ponto focal e plano de ação (Atenção)",
              w: `Health Score ${h.score}.`,
              p: bizAdd(ctx.hoje, 5, ctx.feriados),
              r: "CS",
              fixo: true,
            },
          ]
        : [];
    },
  },
  {
    id: "risco",
    grupo: "Health Score",
    semImpl: true,
    pri: 2,
    pausa: true,
    nome: "Alerta de Em risco",
    gatilho: "Health Score abaixo de 40 ou evento crítico",
    acao: "Reunião com o ponto focal e, se necessário, com o decisor",
    prazo: "Até 3 dias úteis",
    run: (e, ctx) => {
      const h = health(e, ctx);
      return h.status === "Em risco"
        ? [
            {
              c: mes(ctx),
              t: "Reunião com o ponto focal (Em risco)",
              w: `${h.criticos.length ? h.criticos.join("; ") : `Health Score ${h.score}`}.`,
              p: bizAdd(ctx.hoje, 3, ctx.feriados),
              r: "CS",
              fixo: true,
            },
          ]
        : [];
    },
  },
  {
    id: "detrator",
    grupo: "Health Score",
    pri: 2,
    nome: "Retorno a detrator de NPS",
    gatilho: "NPS de 0 a 6",
    acao: "Retorno ao respondente para entender o motivo",
    prazo: "Até 48 horas",
    run: (e, ctx) => {
      const n = e.nps;
      return n && temNota(n.nota) && Number(n.nota) <= 6
        ? [
            {
              c: n.data || "x",
              t: `Retorno ao detrator de NPS (${n.nota})`,
              w: `Respondente: ${n.papel || "não informado"}.`,
              p: addD(n.data || ctx.hoje, 2),
              r: "CS",
              fixo: true,
            },
          ]
        : [];
    },
  },
  {
    id: "troca",
    grupo: "Health Score",
    pri: 2,
    nome: "Troca de responsável na escola",
    gatilho: "Troca do ponto focal ou do professor responsável sinalizada",
    acao: "Apresentar a plataforma ao novo responsável e oferecer treinamento",
    prazo: "Até 3 dias úteis",
    run: (e, ctx) => {
      const tr = e.trocaEm;
      return tr && !ultimaInteracao(e, (i) => i.data >= tr)
        ? [
            {
              c: tr,
              t: "Contato com o novo responsável",
              w: `Troca sinalizada em ${fmt(tr)}.`,
              p: bizAdd(tr, 3, ctx.feriados),
              r: "CS",
            },
          ]
        : [];
    },
  },
  {
    id: "resultados",
    grupo: "Acompanhamento",
    pri: 2,
    pausa: true,
    nome: "Reuniões de resultados",
    gatilho: "Fim do bimestre ou trimestre sem reunião de resultados",
    acao: "Reunião de resultados com o ponto focal (decisor ao menos 1 vez por semestre)",
    prazo: "60 dias (bimestral) ou 90 dias (trimestral) desde a última",
    run: (e, ctx) => {
      if (!["Acompanhamento", "Conclusão e renovação"].includes(fase(e))) return [];
      const org = e.calendario?.organizacao;
      const lim = org === "Trimestral" ? 90 : 60;
      const l = ultimaInteracao(e, (i) => i.tipo === "Reunião de resultados") || e.faseDesde;
      return l && (days(l, ctx.hoje) ?? 0) >= lim
        ? [
            {
              c: l,
              t: `Reunião de resultados (${(org || "Bimestral").toLowerCase()})`,
              w: `Última em ${fmt(l)}. Pauta: uso, progresso, objetivos da escola, boas práticas e plano de ação.`,
              p: bizAdd(ctx.hoje, 5, ctx.feriados),
              r: "CS",
              fixo: true,
            },
          ]
        : [];
    },
  },
  {
    id: "plantao",
    grupo: "Acompanhamento",
    pri: 3,
    pausa: true,
    nome: "Plantões de dúvidas",
    gatilho: "Intervalo do plantão da escola vencido",
    acao: "Plantão de dúvidas, pode ser coletivo",
    prazo: "Bimestral, trimestral ou conforme a necessidade",
    run: (e, ctx) => {
      if (!["Adoção", "Acompanhamento"].includes(fase(e))) return [];
      const f = e.calendario?.plantao || "Bimestral";
      if (f === "Conforme a necessidade") return [];
      const lim = f === "Trimestral" ? 90 : 60;
      // sem plantão registrado, conta da data mais recente entre a primeira aula e a entrada na fase
      const l =
        ultimaInteracao(e, (i) => i.tipo === "Plantão de dúvidas") ||
        [e.impl?.primeiraAula, e.faseDesde]
          .filter((d): d is Data => !!d)
          .sort()
          .pop();
      return l && (days(l, ctx.hoje) ?? 0) >= lim
        ? [
            {
              c: l,
              t: `Plantão de dúvidas (${f.toLowerCase()})`,
              w: `Último plantão ou primeira aula em ${fmt(l)}.`,
              p: bizAdd(ctx.hoje, 5, ctx.feriados),
              r: "CS",
              fixo: true,
            },
          ]
        : [];
    },
  },
  {
    id: "janela",
    grupo: "Renovação",
    pri: 2,
    nome: "Janela de decisão da escola",
    gatilho: "Faltam 60 dias para a escola decidir os parceiros do próximo ano",
    acao: "Mover para Conclusão e renovação e marcar a reunião de encerramento do ciclo",
    prazo: "60 dias antes da decisão da escola",
    run: (e, ctx) => {
      const d = e.calendario?.decisaoParceiros;
      if (!d) return [];
      const falta = days(ctx.hoje, d) ?? -1;
      const st = e.renovacao?.status;
      return falta <= 60 && falta >= 0 && fase(e) !== "Conclusão e renovação" && st !== "Renovado" && st !== "Não renovado"
        ? [
            {
              c: d,
              t: "Iniciar Conclusão e renovação",
              w: `A escola decide os parceiros em ${fmt(d)}. Reunião de resultados e encerramento antes dessa data.`,
              p: bizAdd(ctx.hoje, 5, ctx.feriados),
              r: "CS",
            },
          ]
        : [];
    },
  },
  {
    id: "regua",
    grupo: "Renovação",
    pri: 2,
    nome: "Régua de renovação 60 e 30 dias",
    gatilho: "60 e 30 dias antes do vencimento",
    acao: "Enviar a proposta (60 dias); fechar e atualizar os dados contratuais (30 dias); assinar pelo Clicksign",
    prazo: "60 e 30 dias antes do vencimento",
    run: (e, ctx) => {
      const r = e.renovacao ?? {};
      if (!r.vencimento || r.status === "Renovado" || r.status === "Não renovado") return [];
      const d = days(ctx.hoje, r.vencimento) ?? 0;
      const o: TarefaRotina[] = [];
      if (d <= 60 && (r.status || "Em aberto") === "Em aberto")
        o.push({
          c: `60:${r.vencimento}`,
          t: "Enviar a proposta de renovação",
          w: `Vencimento em ${fmt(r.vencimento)} (${d} dias).`,
          p: addD(r.vencimento, -60),
          r: "CS",
        });
      if (d <= 30 && r.status !== "Em assinatura")
        o.push({
          c: `30:${r.vencimento}`,
          t: "Fechar a renovação e atualizar os dados contratuais",
          w: `Vencimento em ${fmt(r.vencimento)} (${d} dias). Atendimento personalizado e assinatura pelo Clicksign.`,
          p: addD(r.vencimento, -30),
          r: "CS",
        });
      return o;
    },
  },
  {
    id: "saida",
    grupo: "Renovação",
    pri: 3,
    nome: "Saída do cliente e reconquista",
    gatilho: "Contrato não renovado",
    acao: "Conversa de saída e motivo padronizado; contato de reconquista após 6 meses",
    prazo: "Na saída e 6 meses depois",
    run: (e, ctx) => {
      if (e.renovacao?.status !== "Não renovado") return [];
      const s = e.saida ?? {};
      const o: TarefaRotina[] = [];
      if (!s.motivo)
        o.push({
          c: "motivo",
          t: "Conversa de saída com o decisor e motivo registrado",
          w: "Lista padronizada: preço, baixo uso, troca de gestão, orçamento, concorrente ou outro.",
          p: bizAdd(s.em || ctx.hoje, 5, ctx.feriados),
          r: "CS",
        });
      if (s.em && (days(s.em, ctx.hoje) ?? 0) >= 175)
        o.push({
          c: "reconquista",
          t: "Contato de reconquista",
          w: `Saída em ${fmt(s.em)}. Motivo: ${s.motivo || "não registrado"}.`,
          p: addD(s.em, 182),
          r: "CS",
        });
      return o;
    },
  },
];

export const ROTINA_POR_ID: Record<string, Rotina> = Object.fromEntries(ROTINAS.map((r) => [r.id, r]));

/** Rotina ativa quando `config.rotinas[id].ativa !== false`. */
export const rotinaAtiva = (id: string, ctx: Ctx): boolean => ctx.config.rotinas[id]?.ativa !== false;
