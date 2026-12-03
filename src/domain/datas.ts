/**
 * Funções de data (seção 4.4). Todas trabalham com texto AAAA-MM-DD e aritmética em UTC,
 * para não sofrer com fuso nem horário de verão. "Hoje" vem sempre do contexto.
 */
import type { Data } from "./modelo.js";

const DIA = 864e5;
const pad = (n: number) => String(n).padStart(2, "0");

/** Date (UTC) → AAAA-MM-DD. */
export const iso = (d: Date): Data => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** AAAA-MM-DD (ou ISO com hora) → Date em UTC; null se vazio ou inválido. */
export function pd(s: string | null | undefined): Date | null {
  if (!s) return null;
  const [y, m, d] = String(s).slice(0, 10).split("-").map(Number);
  if (!y || !m) return null;
  return new Date(Date.UTC(y, m - 1, d || 1));
}

/** "Hoje" no fuso America/Sao_Paulo para o instante dado. */
export function hojeSaoPaulo(agora: Date = new Date()): Data {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

/** b − a em dias corridos (b padrão = hoje). null se alguma data faltar. */
export function days(a: string | null | undefined, b: string | null | undefined): number | null {
  const x = pd(a);
  const y = pd(b);
  return x && y ? Math.round((y.getTime() - x.getTime()) / DIA) : null;
}

/** Soma n dias corridos (n pode ser negativo). */
export function addD(s: Data, n: number): Data {
  const d = pd(s);
  if (!d) throw new Error(`Data inválida: ${s}`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

export const ehFimDeSemana = (s: Data): boolean => {
  const w = pd(s)!.getUTCDay();
  return w === 0 || w === 6;
};

/** Soma n dias úteis (n ≥ 0), pulando sábados, domingos e os feriados informados. */
export function bizAdd(s: Data, n: number, feriados: ReadonlySet<Data> = new Set()): Data {
  let d = s;
  let falta = n;
  while (falta > 0) {
    d = addD(d, 1);
    if (!ehFimDeSemana(d) && !feriados.has(d)) falta--;
  }
  return d;
}

/** AAAA-MM-DD → DD/MM/AAAA, como nos textos das tarefas. */
export function fmt(s: string | null | undefined): string {
  if (!s) return "—";
  const [y, m, d] = String(s).slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Maior de duas datas AAAA-MM-DD. */
export const maxData = (a: Data, b: Data): Data => (a > b ? a : b);
