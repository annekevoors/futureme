/**
 * Feriados nacionais (decisão D6: só os nacionais; municipais ficam de fora).
 * Feriados extras podem vir da tabela `feriado` e ser somados no contexto.
 */
import type { Data } from "./modelo.js";
import { addD, iso } from "./datas.js";

const FIXOS: [string, string][] = [
  ["01-01", "Confraternização Universal"],
  ["04-21", "Tiradentes"],
  ["05-01", "Dia do Trabalho"],
  ["09-07", "Independência do Brasil"],
  ["10-12", "Nossa Senhora Aparecida"],
  ["11-02", "Finados"],
  ["11-15", "Proclamação da República"],
  ["12-25", "Natal"],
];

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function pascoa(ano: number): Data {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(new Date(Date.UTC(ano, mes - 1, dia)));
}

export interface OpcoesFeriados {
  /** Inclui os pontos facultativos nacionais (Carnaval e Corpus Christi). Padrão: false. */
  incluirFacultativos?: boolean;
}

export function feriadosNacionais(ano: number, op: OpcoesFeriados = {}): { data: Data; descricao: string }[] {
  const out = FIXOS.map(([md, descricao]) => ({ data: `${ano}-${md}`, descricao }));
  // Dia Nacional de Zumbi e da Consciência Negra: feriado nacional desde 2024 (Lei 14.759/2023).
  if (ano >= 2024) out.push({ data: `${ano}-11-20`, descricao: "Consciência Negra" });
  const p = pascoa(ano);
  out.push({ data: addD(p, -2), descricao: "Sexta-feira Santa" });
  if (op.incluirFacultativos) {
    out.push({ data: addD(p, -48), descricao: "Carnaval (segunda)" });
    out.push({ data: addD(p, -47), descricao: "Carnaval (terça)" });
    out.push({ data: addD(p, 60), descricao: "Corpus Christi" });
  }
  return out.sort((x, y) => x.data.localeCompare(y.data));
}

/** Conjunto de feriados para um intervalo de anos, somando extras (ex.: tabela `feriado`). */
export function conjuntoFeriados(anoIni: number, anoFim: number, extras: Data[] = [], op: OpcoesFeriados = {}): Set<Data> {
  const s = new Set<Data>(extras);
  for (let a = anoIni; a <= anoFim; a++) for (const f of feriadosNacionais(a, op)) s.add(f.data);
  return s;
}
