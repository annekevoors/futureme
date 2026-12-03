import { adminEmails } from "../config.js";
import type { Usuario } from "../db/generated/client.js";
import { auditar, ErroApi, type Ator, type Deps } from "./base.js";

export interface PerfilGoogle {
  email: string;
  email_verified?: boolean;
  name?: string;
  /** Domínio do Google Workspace da conta. */
  hd?: string;
}

/**
 * Valida o perfil do Google e devolve o usuário (criado no primeiro login).
 * Só entra conta verificada do domínio da empresa (decisão D1); usuário desativado não entra.
 */
export async function entrarComGoogle(d: Deps, p: PerfilGoogle): Promise<Usuario> {
  const email = p.email?.toLowerCase().trim();
  const dominio = d.cfg.ALLOWED_DOMAIN.toLowerCase();
  if (!email || p.email_verified === false) throw new ErroApi(403, "Conta do Google sem e-mail verificado.");
  if (!email.endsWith(`@${dominio}`) || (p.hd && p.hd.toLowerCase() !== dominio))
    throw new ErroApi(403, `Entre com a sua conta @${dominio}.`);
  return provisionar(d, email, p.name || email.split("@")[0]!);
}

export async function provisionar(d: Deps, email: string, nome: string): Promise<Usuario> {
  const existente = await d.db.usuario.findUnique({ where: { email } });
  if (existente) {
    if (!existente.ativo) throw new ErroApi(403, "Seu acesso ao painel está desativado. Fale com um admin.");
    return existente;
  }
  const admins = adminEmails(d.cfg);
  const nenhumAdmin = (await d.db.usuario.count({ where: { papel: "admin" } })) === 0;
  // o primeiro usuário vira admin se ninguém estiver em ADMIN_EMAILS, para o painel não ficar sem dono
  const papel = admins.has(email) || (nenhumAdmin && admins.size === 0) ? "admin" : "cs";
  const u = await d.db.usuario.create({ data: { email, nome, papel } });
  await auditar(d.db, { id: u.id, nome: u.nome, papel: u.papel }, "usuario", u.id, null, { email, nome, papel });
  d.eventos.emitir("usuarios", u.id);
  return u;
}

export const usuarioDoc = (u: Usuario) => ({
  id: u.id,
  nome: u.nome,
  email: u.email,
  papel: u.papel,
  ativo: u.ativo,
  hubspotOwnerId: u.hubspotOwnerId,
});

export async function listarUsuarios(d: Deps) {
  return (await d.db.usuario.findMany({ orderBy: { nome: "asc" } })).map(usuarioDoc);
}

export async function salvarUsuario(
  d: Deps,
  ator: Ator,
  id: string,
  p: { nome?: string; papel?: Usuario["papel"]; ativo?: boolean; hubspotOwnerId?: string | null },
) {
  const u = await d.db.$transaction(async (tx) => {
    const antes = await tx.usuario.findUnique({ where: { id } });
    if (!antes) throw new ErroApi(404, "Usuário não encontrado.");
    if (antes.id === ator.id && (p.papel && p.papel !== "admin" || p.ativo === false))
      throw new ErroApi(400, "Você não pode tirar o seu próprio acesso de admin.");
    const u = await tx.usuario.update({ where: { id }, data: p });
    await auditar(tx, ator, "usuario", id, usuarioDoc(antes), usuarioDoc(u));
    return u;
  });
  d.eventos.emitir("usuarios", id);
  d.eventos.emitir("config", "main");
  return usuarioDoc(u);
}

/** Usuário pelo nome (o seletor de CS do painel trabalha com nomes). */
export async function idPorNome(d: Deps, nome: string | null | undefined): Promise<string | null> {
  if (!nome) return null;
  const u = await d.db.usuario.findFirst({ where: { nome, ativo: true } });
  if (!u) throw new ErroApi(400, `Usuário "${nome}" não encontrado.`);
  return u.id;
}
