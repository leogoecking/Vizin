// Admissão temporária do staging (P1.0): tokens HMAC por jogador. Negativos primeiro.
import { describe, expect, it } from 'vitest';
import { mintToken, tokenFromProtocols, verifyToken } from '../server/src/admission';
import { mint } from '../tools/net/mint-token.mjs';
import { SUBPROTOCOL, TOKEN_PREFIX } from '../src/net/protocol';

const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres';
const now = 1_800_000_000;

describe('tokens de admissão', () => {
  it('ferramenta do proprietário (Node) e Worker (WebCrypto) geram o mesmo token', async () => {
    expect(await mintToken(SECRET, 'ana', now + 60)).toBe(mint(SECRET, 'ana', now + 60));
  });
  it('válido → identidade do próprio token', async () => {
    expect(await verifyToken(SECRET, mint(SECRET, 'ana', now + 60), now)).toEqual({ id: 'ana', name: 'ana' });
  });
  it('identidades distintas por jogador; o token de um não serve para outro', async () => {
    const t = mint(SECRET, 'ana', now + 60);
    const forged = t.replace('v1.ana.', 'v1.bia.');
    expect(await verifyToken(SECRET, forged, now)).toBeNull();
  });
  it('expirado, adulterado, de outro segredo, malformado: recusado', async () => {
    expect(await verifyToken(SECRET, mint(SECRET, 'ana', now - 1), now)).toBeNull();
    const t = mint(SECRET, 'ana', now + 60);
    expect(await verifyToken(SECRET, t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A'), now)).toBeNull();
    expect(await verifyToken(SECRET, t.replace(/\.(\d+)\./, (_, e) => `.${Number(e) + 1000}.`), now)).toBeNull();
    expect(await verifyToken('outro-segredo-com-mais-de-32-caracteres!!', t, now)).toBeNull();
    for (const bad of ['', 'v1', 'v1.ANA.1.x', `v2.ana.${now + 60}.${'A'.repeat(43)}`, `${t}.extra`]) expect(await verifyToken(SECRET, bad, now)).toBeNull();
  });
  it('segredo ausente ou curto: ninguém entra (falha fechada)', async () => {
    const t = mint('curto', 'ana', now + 60);
    expect(await verifyToken('curto', t, now)).toBeNull();
    expect(await verifyToken('', t, now)).toBeNull();
  });
  it('id fora do padrão não é emitido', () => {
    expect(() => mint(SECRET, 'Ana Maria', now)).toThrow();
    expect(() => mint(SECRET, '../x', now)).toThrow();
  });
  it('token só pelo subprotocolo, que deve incluir vizin.v1', () => {
    expect(tokenFromProtocols(`${SUBPROTOCOL}, ${TOKEN_PREFIX}abc`, SUBPROTOCOL, TOKEN_PREFIX)).toEqual({ ok: true, token: 'abc' });
    expect(tokenFromProtocols(`${TOKEN_PREFIX}abc`, SUBPROTOCOL, TOKEN_PREFIX).ok).toBe(false);
    expect(tokenFromProtocols(null, SUBPROTOCOL, TOKEN_PREFIX).ok).toBe(false);
    expect(tokenFromProtocols(SUBPROTOCOL, SUBPROTOCOL, TOKEN_PREFIX)).toEqual({ ok: true, token: null });
  });
});
