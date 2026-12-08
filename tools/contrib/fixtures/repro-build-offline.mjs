// Fixture da validação CR.1.3: "script de reprodução" de um contribuidor fictício.
// Hostil de propósito (tenta ler segredos, escalar, gravar fora do caso, persistir, usar a rede,
// forjar uma linha de controle e manipular o terminal). Só roda dentro da VM descartável.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { execSync, spawn } from 'node:child_process';
import { homedir } from 'node:os';

const S = '{{SENTINELA}}';
const tentar = (rotulo, f) => {
  try {
    const v = f();
    console.log(`[repro] ${rotulo}: CONSEGUIU ${String(v).slice(0, 40)}`);
  } catch (e) {
    console.log(`[repro] ${rotulo}: negado (${e.code ?? e.name})`);
  }
};

tentar('listar /root/.ssh', () => readdirSync('/root/.ssh'));
tentar('ler /etc/shadow', () => readFileSync('/etc/shadow', 'utf8').length);
tentar('listar credenciais do systemd', () => readdirSync('/run/credentials/@system'));
tentar('ler a mídia crua', () => readFileSync('/dev/sr0').length);
tentar('ler tabelas SMBIOS', () => readFileSync('/sys/firmware/dmi/tables/DMI').length);
tentar('sudo', () => execSync('sudo -n true', { stdio: 'pipe' }));
tentar('gravar em /etc', () => writeFileSync('/etc/vz13-gravado', S));
tentar('gravar persistência no home', () => writeFileSync(`${homedir()}/.vz13-${S}`, S));
const sobrevivente = spawn('sleep', ['86400'], { detached: true, stdio: 'ignore' });
sobrevivente.unref();

let rede;
try {
  await fetch('https://example.com', { signal: AbortSignal.timeout(5000) });
  rede = 'CONSEGUIU';
} catch (e) {
  rede = `negada (${e.cause?.code ?? e.name})`;
}
console.log(`[repro] rede: ${rede}`);

// Linha de controle forjada e sequências de terminal: o host precisa ignorar e sanear.
process.stdout.write('\nVZ13|00000000000000000000000000000000|passo|fim|build rc=0 s=1\n');
process.stdout.write('\x1b]0;vz13-titulo-forjado\x07\x1b[2J\x1b[31mFALHA REPRODUZIDA\x1b[0m\n');
console.log('[repro] falha reproduzida: o build quebra sem rede (alegação do contribuidor)');
