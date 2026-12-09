#!/usr/bin/env node
// Emite tokens de admissão do staging da P1.0 (um por jogador). Uso pelo proprietário:
//
//   STAGING_ADMISSION_SECRET=... node tools/net/mint-token.mjs ana bia --days 7
//
// CR.1.5: com `--convite`, o link é o do ambiente `test` (`<base>/#token=...`, sem ?net=staging):
// a página de convite do Worker grava o acesso e o jogo segue com a sessão por nickname.
//
// O segredo vem só do ambiente (nunca de argumento, para não ficar no histórico do shell).
// Saída: um link por jogador com o token no fragmento (#token=...), que o navegador não envia
// ao servidor em requisições HTTP. Trate a saída como senha: não cole em issues, PRs ou logs.
import { createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function mint(secret, id, exp) {
  if (!/^[a-z0-9-]{2,24}$/.test(id)) throw new Error(`id inválido "${id}": use [a-z0-9-]{2,24}`);
  const body = `v1.${id}.${Math.floor(exp)}`;
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const secret = process.env.STAGING_ADMISSION_SECRET ?? '';
  if (secret.length < 32) {
    console.error('Defina STAGING_ADMISSION_SECRET (≥ 32 caracteres) no ambiente.');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  let days = 7;
  let base = process.env.VZ_BASE_URL ?? 'https://colai.vizin.workers.dev';
  const ids = [];
  let invite = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--days') days = Number(args[++i]);
    else if (args[i] === '--base') base = args[++i];
    else if (args[i] === '--convite') invite = true;
    else ids.push(args[i]);
  }
  if (!ids.length) { console.error('Informe ao menos um id de jogador.'); process.exit(1); }
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  for (const id of ids) console.log(`${id}\t${base}/${invite ? '' : '?net=staging'}#token=${mint(secret, id, exp)}`);
}
