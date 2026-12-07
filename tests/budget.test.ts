// O orçamento de infraestrutura (docs/infrastructure-budget.md) é gerado pelo modelo:
// a tabela do documento não pode divergir do código, e as conclusões que guiam a
// arquitetura precisam continuar valendo se alguém mudar uma premissa.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { alwaysOnGbSeconds, ASSUMPTIONS, CHAT, estimate, FREE, IDENTITY, identityUsage, lookupCeilingReads, LOOK_LIMITS, lookScenarios, NOT_MODELED, PROFILES, report, shares, withChat, withLook } from '../tools/budget/model';
import { RULES } from '../server/src/auth/guard';
import { DEFAULT_DAILY_CAP, DEFAULT_LOOK_ACCOUNT_DAILY, DEFAULT_LOOK_GLOBAL_DAILY, DEFAULT_NET_HOURLY_CAP } from '../server/src/auth/api';
import { LIMITS } from '../server/src/room/core';
import { LOOK_BURST, LOOK_RATE } from '../src/net/session';

const calm = PROFILES.find((p) => p.id === 'calmo')!;
const typical = PROFILES.find((p) => p.id === 'tipico')!;
const intense = PROFILES.find((p) => p.id === 'intenso')!;
const worst = (s: Record<string, number>) => Math.max(...Object.values(s));
const top = (s: Record<string, number>) => Object.entries(s).sort((a, b) => b[1] - a[1])[0][0];
const doc = readFileSync('docs/infrastructure-budget.md', 'utf8');

describe('orçamento de infraestrutura', () => {
  it('as tabelas do documento são a saída atual do modelo (npm run budget)', () => {
    const block = doc.split('<!-- tabelas:inicio -->')[1].split('<!-- tabelas:fim -->')[0].trim();
    expect(block).toBe(report().trim());
  });

  it('a alpha (25 simultâneos, 6 h, perfil típico) usa menos de 25% de qualquer franquia', () => {
    expect(worst(shares(estimate({ users: 25, hours: 6, profile: typical })))).toBeLessThan(0.25);
  });

  it('o gargalo do perfil intenso é a requisição de Durable Object por mensagem recebida', () => {
    expect(top(shares(estimate({ users: 100, hours: 12, profile: intense })))).toBe('DO req.');
  });

  it('no perfil calmo, as gravações por conexão no D1 viram o gargalo', () => {
    expect(top(shares(estimate({ users: 100, hours: 12, profile: calm })))).toBe('D1 linhas grav.');
  });

  it('uma sala não elegível à hibernação consome a maior parte da duração diária; duas estouram', () => {
    expect(alwaysOnGbSeconds(1, 24) / FREE.doGbSeconds).toBeGreaterThan(0.8);
    expect(alwaysOnGbSeconds(2, 24)).toBeGreaterThan(FREE.doGbSeconds);
  });

  it('reconexões e deploys aumentam conexões, gravações e leituras (custos por conexão)', () => {
    const base = estimate({ users: 30, hours: 12, profile: typical });
    const calmNet = estimate({ users: 30, hours: 12, profile: typical }, { ...ASSUMPTIONS, reconnectsPerUserHour: 0, deploysPerDay: 0 });
    expect(base.connections).toBeGreaterThan(calmNet.connections);
    expect(base.doRowsWritten).toBeGreaterThan(calmNet.doRowsWritten);
    expect(base.d1RowsWritten).toBeGreaterThan(calmNet.d1RowsWritten);
    expect(base.d1RowsRead).toBeGreaterThan(calmNet.d1RowsRead);
  });

  it('o fator de índice multiplica as gravações (tabela + índice)', () => {
    const noIdx = estimate({ users: 30, hours: 12, profile: typical }, { ...ASSUMPTIONS, d1IndexFactor: 1, doIndexFactor: 1 });
    const idx = estimate({ users: 30, hours: 12, profile: typical });
    expect(idx.d1RowsWritten).toBeCloseTo(noIdx.d1RowsWritten * ASSUMPTIONS.d1IndexFactor);
    expect(idx.doRowsWritten).toBeCloseTo(noIdx.doRowsWritten * ASSUMPTIONS.doIndexFactor);
  });

  it('moderação custa requisições de Worker e de DO (API + RPC à sala)', () => {
    const none = { ...ASSUMPTIONS, blocksPerUserHour: 0, reportsPerUserHour: 0, modActionsPerUserHour: 0 };
    const a = estimate({ users: 30, hours: 12, profile: typical });
    const b = estimate({ users: 30, hours: 12, profile: typical }, none);
    const ops = 30 * 12 * (ASSUMPTIONS.blocksPerUserHour + ASSUMPTIONS.reportsPerUserHour + ASSUMPTIONS.modActionsPerUserHour);
    expect(a.workerRequests - b.workerRequests).toBeCloseTo(ops);
    expect(a.doRequests - b.doRequests).toBeCloseTo(ops);
  });

  it('heartbeat de aplicação custa sobretudo requisições, não duração contínua (estado elegível à hibernação não é cobrado)', () => {
    // 30 pessoas, um ping a cada 30 s, 24 h
    const msgs = 30 * 24 * 120;
    const gbs = (msgs * ASSUMPTIONS.secondsPerMsg + Math.min(msgs, 24 * 360) * ASSUMPTIONS.secondsPerWake) * 0.125;
    expect(gbs / FREE.doGbSeconds).toBeLessThan(0.02);
    expect(gbs).toBeLessThan(alwaysOnGbSeconds(1, 24) / 50);
    expect(doc).not.toMatch(/duração quase contínua/);
  });

  it('o documento lista o que o modelo não cobre', () => {
    expect(NOT_MODELED.length).toBeGreaterThan(0);
    expect(doc).toContain('Custos modelados e não modelados');
  });

  it('P1.1: os tetos de aparência do modelo são os do código (cliente ≤ servidor)', () => {
    expect(LOOK_LIMITS.agora.clientPerMin).toBeCloseTo(LOOK_RATE * 60);
    expect(LOOK_LIMITS.agora.serverPerMin).toBeCloseTo(LIMITS.look.rate * 60);
    expect(LOOK_RATE).toBeLessThan(LIMITS.look.rate);
    expect(LOOK_BURST).toBeLessThan(LIMITS.look.burst);
  });

  it('P1.1: troca de aparência normal não muda o consumo; até a saturação de 25 jogadores por 24 h cabe na franquia', () => {
    const base = Math.max(...Object.values(shares(withLook(25, 24, 0))));
    const [, normal, , client, server] = lookScenarios(LOOK_LIMITS.agora).map((sc) => Math.max(...Object.values(shares(withLook(25, 24, sc.perMin)))));
    expect(normal - base).toBeLessThan(0.005);
    expect(client).toBeLessThan(1);
    expect(server).toBeLessThan(1);
  });

  it('identidade (P1.2a): os números do modelo são os limites do código', () => {
    expect(IDENTITY.dailyCap).toBe(DEFAULT_DAILY_CAP);
    expect(IDENTITY.netHourlyCap).toBe(DEFAULT_NET_HOURLY_CAP);
    expect(IDENTITY.lookAccountDaily).toBe(DEFAULT_LOOK_ACCOUNT_DAILY);
    expect(IDENTITY.lookGlobalDaily).toBe(DEFAULT_LOOK_GLOBAL_DAILY);
    expect(IDENTITY.lookupNetPerSec).toBe(RULES.lookupNet.rate);
    expect(IDENTITY.lookSessionBurst).toBe(RULES.lookSession.burst);
    expect(IDENTITY.lookSessionPerSec).toBeCloseTo(RULES.lookSession.rate);
  });

  it('identidade (P1.2a): metas de consumo; as garantias globais somadas ficam abaixo de 25% das gravações; o teto de leituras por consultas é a franquia do Worker', () => {
    const i = identityUsage(100, 12);
    expect(i.d1RowsRead / FREE.d1RowsRead).toBeLessThan(0.1);
    expect(i.d1RowsWritten / FREE.d1RowsWritten).toBeLessThan(0.15);
    const worst = IDENTITY.dailyCap * IDENTITY.signupWrites + IDENTITY.lookGlobalDaily * IDENTITY.lookWrites;
    expect(worst / FREE.d1RowsWritten).toBeLessThan(0.25);
    expect(lookupCeilingReads() / FREE.d1RowsRead).toBeLessThan(0.1);
  });

  it('chat (P1.3a): os tetos do modelo são os do código; nada grava no D1 nem cria linha no SQLite por mensagem', async () => {
    const { CHAT_LIMITS, CHAT_SLOW } = await import('../src/net/chat-text');
    expect(CHAT.serverPerMin).toBeCloseTo(CHAT_LIMITS.minRate * 60, 6);
    expect(CHAT.slowPerMin).toBeCloseTo(60_000 / CHAT_SLOW.gapMs, 6);
    expect(CHAT.slowTrigger).toBe(CHAT_SLOW.trigger);
    expect(CHAT.d1RowsPerMsg + CHAT.doRowsPerMsg).toBe(0);
    const base = withChat(25, 24, 0);
    const peak = withChat(25, 24, CHAT.serverPerMin);
    expect(peak.d1RowsWritten).toBe(base.d1RowsWritten);
    expect(peak.doRowsWritten).toBe(base.doRowsWritten);
  });

  it('chat (P1.3a): 25 jogadores por 24 h com movimento + aparência + chat intenso cabem na franquia; até o teto do servidor cabe', () => {
    const intense = shares(withChat(25, 24, 3));
    expect(Math.max(...Object.values(intense))).toBeLessThan(1);
    const cap = shares(withChat(25, 24, CHAT.serverPerMin));
    expect(Math.max(...Object.values(cap))).toBeLessThan(1);
    expect(intense['D1 linhas grav.']).toBe(shares(withChat(25, 24, 0))['D1 linhas grav.']);
  });
});
