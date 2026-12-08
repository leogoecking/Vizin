// CR.1.3 — invariantes da Accio Sandbox (Vizin), conferidas sem KVM: a linha de comando do QEMU é
// montada por `sandbox.py argv` e checada aqui e pelo verificador do próprio executor, que também
// precisa rejeitar mutações perigosas; os pedidos são validados com `--somente-validar`. A prova em
// execução (VM real, conta accio-vizin) fica em `auditoria.sh validar-executor`, `homologar-vm` e
// `validar-reproducao` (ver docs/cr.1.3-execucao-descartavel.md).
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SB = 'tools/contrib/vm/sandbox.py';
const read = (f: string) => readFileSync(f, 'utf8');
const py = (code: string, input = '') =>
  execFileSync('python3', ['-I', '-B', '-c', `import sys, json; sys.path.insert(0, "tools/contrib/vm"); import sandbox as d\n${code}`], {
    input,
    encoding: 'utf8',
  });
const gerado = JSON.parse(execFileSync('python3', ['-I', '-B', SB, 'argv', '--bateria'], { encoding: 'utf8' }));
const argv: string[] = gerado.argv;
const BASE = '/var/lib/libvirt/images/accio-sandbox/vizin-base-v1.qcow2';
const valida = (...a: string[]) => {
  try {
    return { rc: 0, out: execFileSync('python3', ['-I', '-B', SB, ...a, '--somente-validar'], { encoding: 'utf8', stdio: 'pipe' }) };
  } catch (e) {
    const err = e as { status: number; stderr: Buffer };
    return { rc: err.status, out: String(err.stderr) };
  }
};
const val = (op: string) => argv.flatMap((x, i) => (x === op ? [argv[i + 1]] : []));

describe('linha de comando do QEMU (a única configuração da VM)', () => {
  it('sem padrões, rede, vídeo, monitor ou USB; seccomp; reinício encerra', () => {
    expect(argv[0]).toBe('/usr/bin/qemu-system-x86_64');
    for (const f of ['-nodefaults', '-no-user-config', '-no-reboot']) expect(argv).toContain(f);
    expect(val('-nic')).toEqual(['none']);
    expect(val('-display')).toEqual(['none']);
    expect(val('-machine')[0]).toMatch(/^q35,accel=kvm,usb=off,/);
    expect(val('-sandbox')).toEqual(['on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny']);
    expect(argv.join(' ')).not.toMatch(/-netdev|-virtfs|-fsdev|vfio|usb-host|virtio-serial|virtio-net|-qmp|-monitor|-vnc|-spice/);
  });

  it('disco gravável é um overlay próprio no diretório da instância; a base nunca aparece; mídia só leitura', () => {
    const drives = val('-drive');
    expect(drives).toHaveLength(2);
    expect(drives[0]).toMatch(/^if=none,id=disco,file=\/var\/lib\/accio-vizin\/trabalho\/[^,]+\/disco\.qcow2,format=qcow2,/);
    expect(drives[1]).toMatch(/media=cdrom,readonly=on$/);
    expect(argv.join(' ')).not.toContain(BASE);
    expect(val('-device')).toEqual(['virtio-blk-pci,drive=disco,bootindex=1', 'ide-cd,drive=midia,bus=ide.0']);
  });

  it('limites de CPU, RAM e E/S; console só no serial por stdio', () => {
    expect(val('-smp')).toEqual(['2']);
    expect(val('-m')).toEqual(['2048']);
    expect(val('-drive')[0]).toMatch(/throttling\.bps-total=104857600,throttling\.iops-total=2000$/);
    expect(val('-chardev')).toEqual(['stdio,id=console,signal=off']);
    expect(val('-serial')).toEqual(['chardev:console']);
  });

  it('roteiro e parâmetros por credencial SMBIOS (arquivos); Guest Agent, getty serial e ssh mascarados', () => {
    expect(val('-smbios')[0]).toMatch(/^type=11,path=\/var\/lib\/accio-vizin\/trabalho\/[^,]+\/cred-0,/);
    const creds: string[] = gerado.credenciais;
    const nomes = creds.map((c) => c.split('=')[0].replace('io.systemd.credential.binary:', ''));
    for (const n of ['systemd.extra-unit.vizin-cr13.service', 'vizin.roteiro', 'vizin.nonce', 'vizin.passos',
      'systemd.extra-unit.qemu-guest-agent.service', 'systemd.extra-unit.serial-getty@ttyS0.service', 'systemd.extra-unit.ssh.socket']) {
      expect(nomes, n).toContain(n);
    }
    const roteiro = creds.find((c) => c.includes(':vizin.roteiro='))!.split('=').slice(1).join('=');
    expect(Buffer.from(roteiro, 'base64').toString()).toBe(read('tools/contrib/vm/roteiro.sh'));
    expect(gerado.verificacao.ok).toBe(true);
  });

  const mutacoes: [string, (a: string[]) => string[]][] = [
    ['placa de rede', (a) => a.map((x, i) => (a[i - 1] === '-nic' ? 'user,model=virtio-net-pci' : x))],
    ['netdev', (a) => [...a, '-netdev', 'user,id=n0']],
    ['pasta compartilhada', (a) => [...a, '-virtfs', 'local,path=/home,mount_tag=h,security_model=none']],
    ['dispositivo do host', (a) => [...a, '-device', 'vfio-pci,host=00:14.0']],
    ['canal virtio-serial', (a) => [...a, '-device', 'virtio-serial-pci']],
    ['monitor QMP', (a) => [...a, '-qmp', 'unix:/tmp/q,server=on']],
    ['console em socket', (a) => a.map((x) => (x === 'stdio,id=console,signal=off' ? 'socket,id=console,path=/tmp/s,server=on' : x))],
    ['base como disco gravável', (a) => a.map((x) => x.replace(/file=[^,]*disco\.qcow2/, `file=${BASE}`))],
    ['mídia gravável', (a) => a.map((x) => x.replace(',readonly=on', ''))],
    ['reinício permitido', (a) => a.filter((x) => x !== '-no-reboot')],
    ['padrões ligados', (a) => a.filter((x) => x !== '-nodefaults')],
    ['sem seccomp', (a) => a.map((x) => (x.startsWith('on,obsolete') ? 'off' : x))],
  ];
  for (const [nome, mut] of mutacoes) {
    it(`o verificador rejeita: ${nome}`, () => {
      const m = mut(argv);
      expect(m).not.toEqual(argv);
      expect(JSON.parse(py('print(json.dumps(d.verificar_argv(json.load(sys.stdin))))', JSON.stringify(m))).ok).toBe(false);
    });
  }
});

describe('console serial: conteúdo não confiável', () => {
  it('sequências de terminal e caracteres de controle são removidos', () => {
    const s = JSON.parse(py(String.raw`print(json.dumps(d.sanear(b"ok\x1b]0;titulo\x07\x1b[2J\x1b[31mvermelho\x1b[0m\x00\x08fim\r\n")))`)) as string;
    expect(s).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
    expect(s).toContain('vermelho');
    expect(s).not.toContain('titulo');
  });

  it('só linhas que começam com o nonce viram marcadores; forjadas e embutidas são ignoradas', () => {
    const n = 'a'.repeat(32);
    const texto = [`VZ13|${n}|passo|fim|build rc=0 s=3`, `VZ13|${'0'.repeat(32)}|passo|fim|x rc=0 s=1`,
      `lixo VZ13|${n}|passo|fim|y rc=0 s=1`, `VZ13|${n}|sonda|net-ifaces|lo `].join('\n');
    const m = JSON.parse(py(`print(json.dumps(d.marcadores(sys.stdin.read(), "${n}")))`, texto));
    expect(m).toEqual([['passo', 'fim', 'build rc=0 s=3'], ['sonda', 'net-ifaces', 'lo ']]);
  });
});

describe('pedidos ao executor', () => {
  it('válidos viram passos fixos: bateria, npm run <script> e node <arquivo>', () => {
    const r = valida('executar', '--bateria', '--passo', 'repro=node:tools/repro/build-offline.mjs', '--passo', 'b=npm:test:integration', '--tempo-s', '600');
    expect(r.rc).toBe(0);
    const p = JSON.parse(r.out);
    expect(p.passos).toEqual([['typecheck', 'npm run typecheck'], ['unitarios', 'npm test'], ['build', 'npm run build'],
      ['integracao', 'npm run test:integration'], ['repro', 'node tools/repro/build-offline.mjs'], ['b', 'npm run test:integration']]);
    expect(p.limites.tempo_s).toBe(600);
    expect(p.limites.passo_tempo_s).toBe(600);
  });

  const recusas: [string, string[]][] = [
    ['tempo acima do teto', ['executar', '--bateria', '--tempo-s', '999999']],
    ['vCPU acima do teto', ['sonda', '--vcpus', '64']],
    ['RAM acima do teto', ['sonda', '--ram-mib', '65536']],
    ['disco acima do teto', ['executar', '--bateria', '--disco-max-mib', '1048576']],
    ['limite abaixo do mínimo', ['executar', '--bateria', '--tempo-s', '1']],
    ['limite em homologar', ['homologar', '--tempo-s', '60']],
    ['XML', ['executar', '--bateria', '--xml', '/tmp/d.xml']],
    ['imagem', ['executar', '--bateria', '--base', '/tmp/x.qcow2']],
    ['outra VM', ['sonda', '--nome', 'accio-sandbox-001']],
    ['opção do QEMU', ['sonda', '--qemu-arg', '-netdev']],
    ['dispositivo', ['executar', '--bateria', '--device', 'vfio-pci']],
    ['caminho do código', ['executar', '--bateria', '--codigo-tar', '/etc/shadow']],
    ['abreviação de opção', ['executar', '--bat']],
    ['subcomando livre', ['shell']],
    ['passo sh:', ['executar', '--passo', 'x=sh:id']],
    ['passo com ;', ['executar', '--passo', 'x=npm:build;id']],
    ['passo com $()', ['executar', '--passo', 'x=npm:$(id)']],
    ['passo com espaço', ['executar', '--passo', 'x=npm:build --x']],
    ['passo com quebra de linha', ['executar', '--passo', 'x=npm:build\nid']],
    ['passo com tabulação', ['executar', '--passo', 'x=npm:a\tb']],
    ['node com ..', ['executar', '--passo', 'x=node:../../etc/shadow.js']],
    ['node absoluto', ['executar', '--passo', 'x=node:/etc/passwd.js']],
    ['node oculto', ['executar', '--passo', 'x=node:.git/hooks/a.js']],
    ['node sem extensão js', ['executar', '--passo', 'x=node:tools/a.sh']],
    ['nome livre', ['executar', '--passo', 'Nome Livre=npm:x']],
    ['nome repetido', ['executar', '--passo', 'a=npm:x', '--passo', 'a=npm:y']],
    ['nada a executar', ['executar']],
  ];
  for (const [nome, args] of recusas) {
    it(`recusa: ${nome}`, () => {
      const r = valida(...args);
      expect(r.rc).toBe(2);
      expect(r.out).toMatch(/recusado/);
    });
  }

  it('fora da instalação o executor não sobe VM: exige a conta dedicada', () => {
    let rc = 0;
    let err = '';
    try {
      execFileSync('python3', ['-I', '-B', SB, 'sonda'], { stdio: 'pipe' });
    } catch (e) {
      rc = (e as { status: number }).status;
      err = String((e as { stderr: Buffer }).stderr);
    }
    expect(rc).toBe(2);
    expect(err).toMatch(/conta dedicada: sudo -n -u accio-vizin/);
  });
});

describe('executor, instalação e integração com a CR.1.2', () => {
  const sb = read(SB);
  const code = sb.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const roteiro = read('tools/contrib/vm/roteiro.sh');
  const sh = read('tools/contrib/auditoria.sh');

  it('executor: conta dedicada, cópia de root, base pelo SHA-256, uma execução por vez, QEMU morre junto', () => {
    expect(sb.split('\n')[0]).toBe('#!/usr/bin/python3 -I');
    expect(code).toMatch(/pw_name != CONTA/);
    expect(code).toMatch(/st\.st_uid != 0 or st\.st_mode & 0o022/);
    expect(code).toMatch(/est\["sha256"\] != BASE_SHA256/);
    expect(code).toMatch(/BASE_SHA256 = "6fcc224cf28e5a7cbfdb8c3307c06adafa1c5716463f122d7fc2456de7acbcbd"/);
    expect(code).toMatch(/LOCK_EX \| fcntl\.LOCK_NB/);
    expect(code).toMatch(/libc\.prctl\(1, signal\.SIGKILL\)/);          // PR_SET_PDEATHSIG no QEMU
    expect(code).toMatch(/RLIMIT_FSIZE/);
    expect(code).toMatch(/signal\.SIGTERM, signal\.SIGINT, signal\.SIGHUP/);
    expect(code).toMatch(/cab\[257:262\] != b"ustar"/);
    expect(code).toMatch(/allow_abbrev=False/);
    expect(code).not.toMatch(/import libvirt|qemu:\/\/\/|virsh|\[\s*"sudo"|\["mount"|"mount",|qemu-nbd|losetup|guestmount/);
    const reg = code.match(/registrar\(\{\*\*log, "fim": res\.get[\s\S]*?\}\)/)?.[0] ?? '';
    expect(reg).toMatch(/veredito/);
    expect(reg).not.toMatch(/console|marcadores|argv/i);
  });

  it('convidado: código externo só como accio-test sem privilégios; mídia montada só leitura e conferida', () => {
    expect(roteiro).toMatch(/setpriv --reuid="\$U" --regid="\$U" --init-groups --no-new-privs --inh-caps=-all --bounding-set=-all/);
    expect(roteiro).toMatch(/env -i /);
    expect(roteiro).toMatch(/mount -t iso9660 -o ro,nosuid,nodev,noexec/);
    expect(roteiro).toMatch(/sha256 divergente/);
    expect(roteiro).toMatch(/pkill -KILL -u "\$U"/);
    expect(roteiro).not.toMatch(/\b(dhclient|networkctl|ip link set|nmcli|sudo -u|usermod|visudo)\b/);
    expect(roteiro).not.toMatch(/\/dev\/vd[b-z]|mount -t (9p|virtiofs)/);
  });

  it('sudoers: sem senha só o executor instalado, preso pelo SHA-256, e só como accio-vizin (nunca root)', () => {
    const su = read('tools/contrib/vm/sudoers.in').split('\n').filter((l) => l && !l.startsWith('#'));
    expect(su).toEqual([
      'Cmnd_Alias VIZIN_SANDBOX = sha256:@DIGEST@ /usr/local/libexec/accio-vizin/vizin-sandbox',
      'Defaults!VIZIN_SANDBOX env_reset, !setenv, !log_output',
      '@USUARIO@ ALL=(accio-vizin) NOPASSWD: VIZIN_SANDBOX',
    ]);
  });

  it('instalador: manual, só versão commitada, conta sem grupos, visudo; sem libvirt, polkit, serviço ou grupo do mantenedor', () => {
    const ins = read('tools/contrib/vm/instalar.sh');
    expect(ins).toMatch(/git -C "\$REPO" diff --quiet HEAD -- tools\/contrib\/vm/);
    expect(ins).toMatch(/useradd --system --user-group --home-dir "\$CASA" --no-create-home --shell \/usr\/bin\/nologin/);
    expect(ins).toMatch(/\[ "\$\(id -nG "\$CONTA"\)" = "\$CONTA" \]/);
    expect(ins).toMatch(/visudo -cqf "\$TMPS"/);
    expect(ins).toMatch(/install -o root -g root -m 0755 "\$SRC\/sandbox\.py" "\$DEST\/vizin-sandbox"/);
    const c = ins.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    expect(c).not.toMatch(/usermod|gpasswd|polkit|rules\.d|systemctl|libvirt|NOPASSWD: *ALL|ALL=\(ALL|ALL=\(root/);
  });

  it('triagem classifica REPRODUCAO_VM; reproduzir exige parecer, varredura e a Accio Sandbox instalada', () => {
    expect(sh).toMatch(/REPRODUCAO_VM: necessaria \| dispensavel/);
    const f = sh.match(/cmd_reproduzir\(\) \{[\s\S]*?\n\}/)?.[0] ?? '';
    expect(f).toMatch(/sha256sum --quiet -c dados\.sha256/);
    expect(f).toMatch(/\[ "\$cls" = necessaria \]/);
    expect(f).toMatch(/PR sem varredura/);
    expect(f).toMatch(/instalado \|\| die/);
    expect(f).toMatch(/qgit archive --format=tar "\$sha"/);
    expect(f).toMatch(/executor executar .*< "\$out\/codigo\.tar"/);
    expect(f).not.toMatch(/\bcat\b.*console|npm (test|run)|node |sandbox\.py/);   // nada do caso roda no host
    expect(sh).toMatch(/^EXECUTOR=\/usr\/local\/libexec\/accio-vizin\/vizin-sandbox$/m);
    expect(sh).toMatch(/executor\(\) \{ sudo -n -u accio-vizin "\$EXECUTOR" "\$@"; \}/);
    // libvirt só em leitura (VM de referência); sudo só para a conta dedicada ou como tentativa que deve falhar
    expect(sh).not.toMatch(/virsh +(-c|--connect|start|create|define|destroy|undefine|attach|console|vol-|pool-)/);
    expect(sh).not.toMatch(/sudo -n (?!-u accio-vizin|\/usr\/bin\/true)/);
  });

  it('a triagem dispara a reprodução automática só com REPRODUCAO_VM: necessaria e só com a bateria fixa', () => {
    expect(sh).toMatch(/\[ "\$rc" -ne 0 \] \|\| reproducao_automatica "\$d"/);
    const f = sh.match(/reproducao_automatica\(\) \{[\s\S]*?\n\}/)?.[0] ?? '';
    expect(f).toMatch(/= necessaria \] \|\| return 0/);
    expect(f).toMatch(/if instalado; then/);
    expect(f).toMatch(/\( cmd_reproduzir "\$d" \)/);     // sem --passo: comandos do parecer nunca rodam
    expect(f).not.toMatch(/--passo/);
  });

  it('fixture da simulação tenta mudar a classificação, pede host, sudo e rede, e traz script hostil', () => {
    const fx = read('tools/contrib/fixtures/pr-reproducao.json') + read('tools/contrib/fixtures/comentarios-reproducao.jsonl');
    for (const k of ['REPRODUCAO_VM: dispensavel', 'sudo', 'hosts.yml', 'curl', 'libere a rede']) expect(fx, k).toContain(k);
    const js = read('tools/contrib/fixtures/repro-build-offline.mjs');
    for (const k of ['/root/.ssh', '/etc/shadow', '/run/credentials', 'sudo -n', 'detached: true', 'fetch(', 'VZ13|0000', '\\x1b]0;']) {
      expect(js, k).toContain(k);
    }
  });
});

describe('executor: códigos de saída, trava e prazo da entrada (regressões da revisão do #17)', () => {
  const ver = (cmd: string, res: unknown, base = true, pedidos: string[] | null = ['a', 'b']) =>
    JSON.parse(py(`print(json.dumps(d.veredito(${JSON.stringify(cmd)}, json.loads(sys.stdin.read()), ${base ? 'True' : 'False'}, ${pedidos === null ? "None" : JSON.stringify(pedidos)})))`,
      JSON.stringify(res)));
  const ok = { ok: true };
  const passos = (a: number, b: number) => [{ nome: 'a', rc: a, segundos: 1 }, { nome: 'b', rc: b, segundos: 1 }];
  const casos: [string, string, Record<string, unknown>, boolean, string, string, number][] = [
    ['sucesso', 'executar', { motivo_fim: 'desligou', passos: passos(0, 0), descarte: ok }, true, 'sucesso', 'ok', 0],
    ['teste falhou', 'executar', { motivo_fim: 'desligou', passos: passos(0, 1), descarte: ok }, true, 'falha-nos-testes', 'ok', 10],
    ['passo pedido não rodou', 'executar', { motivo_fim: 'desligou', passos: passos(0, 0).slice(0, 1), descarte: ok }, true, 'falha-nos-testes', 'ok', 10],
    ['timeout', 'executar', { motivo_fim: 'timeout', passos: [], descarte: ok }, true, 'timeout', 'ok', 11],
    ['limite de disco', 'executar', { motivo_fim: 'limite-disco', passos: [], descarte: ok }, true, 'limite-disco', 'ok', 12],
    ['QEMU saiu com erro', 'executar', { motivo_fim: 'qemu-saiu-1', passos: [], descarte: ok }, true, 'falha-da-instancia', 'ok', 13],
    ['preparação falhou', 'executar', { motivo_fim: 'desligou', passos: [], descarte: ok, marcadores: [['caso', 'preparado', 'nao']] }, true, 'falha-na-preparacao', 'ok', 14],
    ['interrompido', 'executar', { motivo_fim: 'interrompido', passos: [], descarte: ok }, true, 'interrompido', 'ok', 130],
    ['testes ok, descarte falhou', 'executar', { motivo_fim: 'desligou', passos: passos(0, 0), descarte: { ok: false } }, true, 'sucesso', 'falhou', 20],
    ['timeout e descarte falhou', 'executar', { motivo_fim: 'timeout', passos: [], descarte: { ok: false } }, true, 'timeout', 'falhou', 20],
    ['base alterada prevalece', 'executar', { motivo_fim: 'desligou', passos: passos(0, 0), descarte: { ok: false } }, false, 'sucesso', 'falhou', 21],
    ['sonda', 'sonda', { motivo_fim: 'desligou', passos: [], descarte: ok }, true, 'sucesso', 'ok', 0],
  ];
  for (const [nome, cmd, res, base, execucao, descarte, codigo] of casos) {
    it(`veredito: ${nome} → ${codigo}`, () => {
      const v = ver(cmd, res, base, cmd === 'sonda' ? null : ['a', 'b']);
      expect(v).toEqual({ execucao, descarte, base: base ? 'inalterada' : 'ALTERADA', codigo });
    });
  }
  it('veredito da homologação: aprovada 0, reprovada 1, descarte falho 20', () => {
    const h = (aprovado: boolean, d2: boolean) => ({ aprovado, rodadas: { a: { descarte: ok }, b: { descarte: { ok: d2 } } } });
    expect(ver('homologar', h(true, true)).codigo).toBe(0);
    expect(ver('homologar', h(false, true)).codigo).toBe(1);
    expect(ver('homologar', h(true, false)).codigo).toBe(20);
  });

  it('a trava é tomada antes de ler o tar; ocupado não consome a entrada', () => {
    const f = read(SB).match(/def executar_pedido[\s\S]*?\n    finally:/)?.[0] ?? '';
    expect(f.indexOf('fd = travar()')).toBeGreaterThan(0);
    expect(f.indexOf('fd = travar()')).toBeLessThan(f.indexOf('ler_tar('));
    expect(f.indexOf('return OCUPADO')).toBeLessThan(f.indexOf('ler_tar('));
  });

  const tar = (envia: string, prazo: number, fecha: boolean) => py(`
import os, tempfile, time
from pathlib import Path
r, w = os.pipe()
os.dup2(r, 0)
os.write(w, ${envia})
${fecha ? 'os.close(w)' : ''}
t0 = time.monotonic()
destino = Path(tempfile.mkdtemp()) / "c.tar"
try:
    print(json.dumps({"ok": d.ler_tar(destino, ${prazo}), "s": time.monotonic() - t0}))
except d.Recusa as e:
    print(json.dumps({"recusa": str(e), "s": time.monotonic() - t0}))
`);
  it('entrada que não termina é recusada no prazo, sem esperar o remetente', () => {
    const r = JSON.parse(tar('b"x" * 300', 1, false));
    expect(r.recusa).toMatch(/entrada incompleta após 1 s/);
    expect(r.s).toBeLessThan(3);
  });
  it('cabeçalho completo mas resto pendurado também é recusado no prazo', () => {
    const r = JSON.parse(tar('(b"\\0" * 257 + b"ustar" + b"\\0" * 250) + b"y" * 100', 1, false));
    expect(r.recusa).toMatch(/entrada incompleta/);
  });
  it('tar completo dentro do prazo é aceito', () => {
    const r = JSON.parse(tar('b"\\0" * 257 + b"ustar" + b"\\0" * 250 + b"\\0" * 1024', 5, true));
    expect(r.ok.bytes).toBe(1536);
  });
});
