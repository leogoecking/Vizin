// O orçamento de infraestrutura (docs/infrastructure-budget.md) é gerado pelo modelo:
// a tabela do documento não pode divergir do código, e as conclusões que guiam a
// arquitetura precisam continuar valendo se alguém mudar uma premissa.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { alwaysOnGbSeconds, estimate, FREE, PROFILES, report, shares } from '../tools/budget/model';

const typical = PROFILES.find((p) => p.id === 'tipico')!;
const intense = PROFILES.find((p) => p.id === 'intenso')!;
const worst = (s: Record<string, number>) => Math.max(...Object.values(s));

describe('orçamento de infraestrutura', () => {
  it('as tabelas do documento são a saída atual do modelo (npm run budget)', () => {
    const doc = readFileSync('docs/infrastructure-budget.md', 'utf8');
    const block = doc.split('<!-- tabelas:inicio -->')[1].split('<!-- tabelas:fim -->')[0].trim();
    expect(block).toBe(report().trim());
  });

  it('a alpha (25 simultâneos, 6 h, perfil típico) usa menos de 25% de qualquer franquia', () => {
    expect(worst(shares(estimate({ users: 25, hours: 6, profile: typical })))).toBeLessThan(0.25);
  });

  it('o gargalo do perfil intenso é a requisição de Durable Object por mensagem recebida', () => {
    const s = shares(estimate({ users: 100, hours: 12, profile: intense }));
    expect(Object.entries(s).sort((a, b) => b[1] - a[1])[0][0]).toBe('DO req.');
  });

  it('uma sala que nunca hiberna consome a maior parte da duração diária; duas estouram', () => {
    expect(alwaysOnGbSeconds(1, 24) / FREE.doGbSeconds).toBeGreaterThan(0.8);
    expect(alwaysOnGbSeconds(2, 24)).toBeGreaterThan(FREE.doGbSeconds);
  });
});
