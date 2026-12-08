// CR.1.4: documentos para a comunidade. Garante que links e comandos citados continuam reais.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const DOCS = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'AGENTS.md',
  '.github/pull_request_template.md',
  '.github/ISSUE_TEMPLATE/bug.md',
  '.github/ISSUE_TEMPLATE/sugestao.md',
  'docs/cr.1.4-preparacao-comunidade.md',
];

// Âncora no estilo do GitHub: minúsculas, sem pontuação (mantém letras acentuadas, dígitos, - e _), espaço vira -.
const slug = (h: string) =>
  h.trim().toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const anchors = (md: string) =>
  new Set(md.split('\n').filter((l) => /^#{1,6} /.test(l)).map((l) => slug(l.replace(/^#+ /, ''))));

describe('CR.1.4: documentos da comunidade', () => {
  it('todos existem', () => {
    for (const f of DOCS) expect(existsSync(join(ROOT, f)), f).toBe(true);
  });

  for (const f of DOCS) {
    it(`links relativos de ${f} apontam para arquivos e âncoras que existem`, () => {
      const md = read(f);
      const links = [...md.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((u) => !/^[a-z]+:/i.test(u));
      for (const link of links) {
        const [path, anchor] = link.split('#');
        const target = path ? normalize(join(dirname(f), path)) : f;
        expect(existsSync(join(ROOT, target)), `${f} → ${link}`).toBe(true);
        if (anchor && target.endsWith('.md')) {
          expect(anchors(read(target)).has(decodeURIComponent(anchor)), `${f} → ${link} (âncora)`).toBe(true);
        }
      }
    });
  }

  it('comandos npm citados existem no package.json', () => {
    const scripts = Object.keys(JSON.parse(read('package.json')).scripts as Record<string, string>);
    for (const f of ['README.md', 'CONTRIBUTING.md', 'AGENTS.md', '.github/pull_request_template.md']) {
      for (const [, s] of read(f).matchAll(/npm run ([a-z][\w:-]*)/g)) expect(scripts, `${f}: npm run ${s}`).toContain(s);
    }
  });

  it('os passos de teste do CONTRIBUTING são os da CI', () => {
    const ci = read('.github/workflows/ci.yml');
    const contrib = read('CONTRIBUTING.md');
    for (const [, s] of ci.matchAll(/run: (npm (?:run [\w:-]+|test))/g)) expect(contrib, s).toContain(s);
  });

  it('AGENTS.md exige o workflow seguro e só cita subcomandos reais do auditoria.sh', () => {
    const agents = read('AGENTS.md');
    const sh = read('tools/contrib/auditoria.sh');
    expect(agents).toMatch(/Obrigatório:\*\* contribuições externas só são analisadas pelo procedimento da \[CR\.1\.2\]/);
    for (const [, cmd] of agents.matchAll(/auditoria\.sh ([a-z-]+)/g)) expect(sh, cmd).toMatch(new RegExp(`^  ${cmd}\\) `, 'm'));
    for (const [, cmd] of agents.matchAll(/`(validar[a-z-]*)`/g)) expect(sh, cmd).toMatch(new RegExp(`^  ${cmd}\\) `, 'm'));
  });

  it('SECURITY.md manda relatar em particular, nunca em issue pública', () => {
    const sec = read('SECURITY.md');
    expect(sec).toMatch(/Não abra issue, PR ou discussão pública/);
    expect(sec).toMatch(/Report a vulnerability/);
  });

  it('templates e documentos novos sem e-mail nem URL com dono do repositório', () => {
    for (const f of DOCS.filter((d) => d !== 'README.md')) {
      const t = read(f);
      expect(t, f).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
      expect(t, f).not.toMatch(/github\.com\/[\w-]+\//);
    }
  });
});
