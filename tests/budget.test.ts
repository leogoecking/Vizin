// O orçamento de infraestrutura (docs/infrastructure-budget.md) é gerado pelo modelo:
// a tabela do documento não pode divergir do código, e as conclusões que guiam a
// arquitetura precisam continuar valendo se alguém mudar uma premissa.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { alwaysOnGbSeconds, ASSUMPTIONS, estimate, FREE, NOT_MODELED, PROFILES, report, shares } from '../tools/budget/model';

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
});
