#!/usr/bin/python3 -I
"""CR.1.3 — Accio Sandbox (Vizin): código externo numa VM QEMU/KVM descartável.

Roda como a conta dedicada `accio-vizin` (sem senha, sem grupos, sem sudo), nunca como root nem
como o mantenedor. O mantenedor chega aqui só por uma regra do sudoers que troca para essa conta e
aceita apenas este arquivo instalado (/usr/local/libexec/accio-vizin/vizin-sandbox), preso pelo
SHA-256. Sem libvirt, polkit ou daemon: um processo QEMU por instância, filho deste.

  estado                   limites, imagem-base autorizada e restos (sem VM)
  sonda                    instância sem código: isolamento, credenciais, sentinelas
  executar [opções] < codigo.tar
                           código do caso (tar pelo stdin) com --bateria e/ou
                           --passo nome=npm:<script> | nome=node:<arquivo.js>
  homologar < main.tar     as rodadas fixas da homologação
  argv                     linha de comando do QEMU que seria usada (testes; não executa)

Não há opção para XML, caminho, imagem, dispositivo, rede ou comando de shell. Limites só podem
ser reduzidos. A imagem-base precisa ter dono root, nenhum bit de escrita e o SHA-256 homologado
antes e depois de cada execução; o QEMU a abre só como backing de um overlay próprio.

Ciclo: tar -> ISO (xorriso; o tar nunca é extraído no host) -> overlay qcow2 em
/var/lib/accio-vizin/trabalho -> QEMU -nodefaults sem rede, seccomp, E/S limitada, RLIMIT_FSIZE,
morte junto com este processo (PR_SET_PDEATHSIG) -> console serial (não confiável: saneado,
limitado, só linhas com o nonce contam) -> fim por desligamento, timeout, limite de disco ou sinal
-> SIGKILL no QEMU e remoção do diretório da instância -> SHA-256 da base de novo.

O roteiro confiável (roteiro.sh) e os parâmetros entram como credenciais SMBIOS do systemd.
`--somente-validar` e `argv` funcionam de qualquer conta e sem KVM: são o que a CI usa.
"""
from __future__ import annotations

import argparse
import base64
import ctypes
import hashlib
import json
import os
import pwd
import re
import resource
import secrets
import select
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

AQUI = Path(__file__).resolve().parent
CONTA = "accio-vizin"
CASA = Path("/var/lib/accio-vizin")
TRABALHO = CASA / "trabalho"
TRAVA = CASA / "trava"
REGISTRO = CASA / "registro.jsonl"
QEMU, QEMU_IMG, XORRISO = "/usr/bin/qemu-system-x86_64", "/usr/bin/qemu-img", "/usr/bin/xorriso"

BASE = "/var/lib/libvirt/images/accio-sandbox/vizin-base-v1.qcow2"
BASE_SHA256 = "6fcc224cf28e5a7cbfdb8c3307c06adafa1c5716463f122d7fc2456de7acbcbd"
BASE_TAMANHO = 2568683520

# Padrão = teto. Os pedíveis só descem até o mínimo.
LIMITES = {
    "vcpus": 2,             # de 12 no host; com nice 10
    "ram_mib": 2048,        # fixa, sem balão
    "disco_max_mib": 3072,  # crescimento do overlay; acima disso a instância é morta
    "io_bps": 104857600,    # 100 MiB/s
    "io_iops": 2000,
    "tempo_s": 1800,        # relógio do host, inclui o boot
    "passo_tempo_s": 900,   # timeout de cada passo dentro da VM
    "console_max_bytes": 4 << 20,
}
MINIMOS = {"vcpus": 1, "ram_mib": 1024, "disco_max_mib": 256, "tempo_s": 60, "passo_tempo_s": 30}
CODIGO_TAR_MAX = 128 << 20
ENTRADA_PRAZO_S = 30        # o tar inteiro precisa chegar neste prazo (a trava já está tomada)

# Códigos de saída: o resultado dos testes, o fim da instância, o descarte e a base não se confundem.
SUCESSO = 0                 # instância desligou sozinha, todos os passos com rc 0, descarte ok, base intacta
FALHA = 1                   # homologação reprovada
RECUSA = 2                  # pedido recusado antes de subir VM (argumentos, entrada, base, instalação)
FALHA_TESTES = 10           # algum passo com rc != 0 ou passo pedido que não rodou
TIMEOUT = 11                # relógio do host esgotado
LIMITE_DISCO = 12           # overlay passou do limite
FALHA_INSTANCIA = 13        # QEMU saiu com erro ou falha do orquestrador
FALHA_PREPARACAO = 14       # mídia ausente/divergente ou extração do código falhou
DESCARTE_FALHOU = 20        # prevalece sobre os anteriores
BASE_ALTERADA = 21          # prevalece sobre todos
OCUPADO, INTERROMPIDO = 75, 130

PARAR = threading.Event()   # sinal recebido: a instância termina como "interrompido"


class Recusa(Exception):
    pass


# ---------------------------------------------------------------- pedido

PASSO = re.compile(r"(?P<nome>[a-z0-9-]{1,40})=(?P<tipo>npm|node):(?P<alvo>[^\s]+)")
NPM_SCRIPT = re.compile(r"[a-z0-9][a-z0-9:._-]{0,39}")
# relativo ao checkout; cada segmento começa por letra, dígito ou _ (sem "..", sem oculto)
NODE_ARQUIVO = re.compile(r"(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,63}/){0,8}[A-Za-z0-9_][A-Za-z0-9._-]{0,63}\.(?:mjs|cjs|js)")
BATERIA = [("typecheck", "npm run typecheck"), ("unitarios", "npm test"), ("build", "npm run build"),
           ("integracao", "npm run test:integration")]
DEPS_IMAGEM = "/home/accio-test/Vizin"     # checkout com node_modules instalado na imagem-base
PATH_IMAGEM = "/usr/local/bin:/usr/bin:/bin"


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Recusa(f"argumentos: {message}")


def parser() -> argparse.ArgumentParser:
    ap = Parser(prog="vizin-sandbox", allow_abbrev=False, add_help=False)
    sub = ap.add_subparsers(dest="cmd", required=True, parser_class=Parser)
    for nome in ("estado", "sonda", "executar", "homologar", "argv"):
        p = sub.add_parser(nome, allow_abbrev=False, add_help=False)
        p.add_argument("--somente-validar", action="store_true")
        if nome in ("sonda", "executar", "argv"):
            for k in MINIMOS:
                p.add_argument("--" + k.replace("_", "-"), dest=k, type=int)
        if nome in ("executar", "argv"):
            p.add_argument("--bateria", action="store_true")
            p.add_argument("--passo", action="append", default=[])
    return ap


def passo(item: str) -> tuple[str, str]:
    m = PASSO.fullmatch(item)
    if not m:
        raise Recusa(f"passo inválido {item!r}: use nome=npm:<script> ou nome=node:<arquivo.js>")
    if m["tipo"] == "npm" and NPM_SCRIPT.fullmatch(m["alvo"]):
        return m["nome"], f"npm run {m['alvo']}"
    if m["tipo"] == "node" and NODE_ARQUIVO.fullmatch(m["alvo"]):
        return m["nome"], f"node {m['alvo']}"
    raise Recusa(f"passo inválido {item!r}: script npm ou arquivo .js/.mjs/.cjs relativo, sem '..' nem metacaracteres")


def normalizar(args) -> dict:
    lim = dict(LIMITES)
    for k, lo in MINIMOS.items():
        v = getattr(args, k, None)
        if v is not None:
            if not lo <= v <= LIMITES[k]:
                raise Recusa(f"limite {k}={v} fora do autorizado [{lo}, {LIMITES[k]}]")
            lim[k] = v
    lim["passo_tempo_s"] = min(lim["passo_tempo_s"], lim["tempo_s"])
    pedido = {"cmd": args.cmd, "limites": lim}
    if args.cmd in ("executar", "argv"):
        passos = (list(BATERIA) if args.bateria else []) + [passo(i) for i in args.passo]
        if args.cmd == "executar" and not passos:
            raise Recusa("nada a executar: use --bateria e/ou --passo")
        if len(passos) > 12 or len({n for n, _ in passos}) != len(passos):
            raise Recusa("no máximo 12 passos, com nomes distintos")
        pedido["passos"] = passos
    return pedido


# ---------------------------------------------------------------- QEMU

def credencial(nome: str, dado: bytes) -> str:
    return f"io.systemd.credential.binary:{nome}={base64.b64encode(dado).decode()}"


UNIT = """[Unit]
Description=Vizin CR.1.3 roteiro descartavel
ConditionPathExists=!/etc/initrd-release
After=local-fs.target systemd-udev-settle.service
SuccessAction=poweroff-force
FailureAction=poweroff-force
[Service]
Type=oneshot
ImportCredential=vizin.*
ExecStart=/bin/bash -c 'exec /bin/bash "$CREDENTIALS_DIRECTORY/vizin.roteiro"'
StandardOutput=tty
StandardError=tty
TTYPath=/dev/ttyS0
TimeoutStartSec=infinity
"""
DROPIN = "[Unit]\nWants=vizin-cr13.service\n"
# Credencial vazia em systemd.extra-unit.* mascara a unit: reforço contra agente e getty no serial.
MASCARAR = ["qemu-guest-agent.service", "serial-getty@ttyS0.service", "spice-vdagentd.service",
            "ssh.service", "ssh.socket"]


def credenciais(params: dict[str, str]) -> list[str]:
    oem = [credencial("systemd.extra-unit.vizin-cr13.service", UNIT.encode()),
           credencial("systemd.unit-dropin.multi-user.target", DROPIN.encode()),
           credencial("vizin.roteiro", (AQUI / "roteiro.sh").read_bytes())]
    oem += [credencial(f"systemd.extra-unit.{u}", b"") for u in MASCARAR]
    oem += [credencial(f"vizin.{k}", v.encode()) for k, v in sorted(params.items())]
    return oem


def qemu_argv(dir_: Path, midia: bool, n_credenciais: int, lim: dict) -> list[str]:
    """Tudo explícito; -nodefaults tira placa de vídeo, rede padrão, monitor, USB e afins."""
    a = [QEMU, "-name", "vizin-sandbox", "-nodefaults", "-no-user-config",
         "-machine", "q35,accel=kvm,usb=off,dump-guest-core=off", "-cpu", "host",
         "-smp", str(lim["vcpus"]), "-m", str(lim["ram_mib"]),
         "-display", "none", "-nic", "none", "-no-reboot",
         "-sandbox", "on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny",
         "-drive", f"if=none,id=disco,file={dir_}/disco.qcow2,format=qcow2,"
                   f"throttling.bps-total={lim['io_bps']},throttling.iops-total={lim['io_iops']}",
         "-device", "virtio-blk-pci,drive=disco,bootindex=1"]
    if midia:
        a += ["-drive", f"if=none,id=midia,file={dir_}/midia.iso,format=raw,media=cdrom,readonly=on",
              "-device", "ide-cd,drive=midia,bus=ide.0"]
    a += ["-smbios", "type=11," + ",".join(f"path={dir_}/cred-{i}" for i in range(n_credenciais)),
          "-chardev", "stdio,id=console,signal=off", "-serial", "chardev:console", "-msg", "timestamp=off"]
    return a


PROIBIDOS = re.compile(r"^-(netdev|net|virtfs|fsdev|qmp|monitor|mon|vnc|spice|usb|usbdevice|audiodev|"
                       r"soundhw|parallel|chroot|runas|incoming|loadvm|object|global|readconfig|"
                       r"add-fd|plugin|gdb|s|bios|kernel|append|initrd)$")
DISPOSITIVOS_OK = {"virtio-blk-pci,drive=disco,bootindex=1", "ide-cd,drive=midia,bus=ide.0"}


def verificar_argv(a: list[str]) -> dict:
    """Confere a linha de comando final (a única configuração da VM) antes de iniciar o QEMU."""
    pares = list(zip(a[1::1], a[2::1] + [""]))
    opcoes = [x for x in a[1:] if x.startswith("-")]
    valor = lambda op: [v for o, v in pares if o == op]
    drives = valor("-drive")
    chk = {
        "binario": a[0] == QEMU,
        "padroes_desligados": "-nodefaults" in opcoes and "-no-user-config" in opcoes,
        "sem_rede": valor("-nic") == ["none"] and not any(PROIBIDOS.match(o) for o in opcoes),
        "so_dispositivos_previstos": set(valor("-device")) <= DISPOSITIVOS_OK,
        "console_so_serial_stdio": valor("-chardev") == ["stdio,id=console,signal=off"]
            and valor("-serial") == ["chardev:console"],
        "disco_gravavel_unico_overlay": len([d for d in drives if "readonly=on" not in d]) == 1
            and all(f"file={TRABALHO}/" in d and BASE not in d for d in drives),
        "midia_somente_leitura": all("readonly=on" in d for d in drives if "id=midia" in d),
        "sem_reinicio": "-no-reboot" in opcoes,
        "seccomp": valor("-sandbox") == ["on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny"],
        "kvm": any(v.startswith("q35,accel=kvm,") for v in valor("-machine")),
    }
    chk["ok"] = all(chk.values())
    return chk


# ---------------------------------------------------------------- console

ANSI = re.compile(rb"\x1b(\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(\x07|\x1b\\)|[@-Z\\-_])")
CONTROLE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]")


def sanear(dado: bytes) -> str:
    texto = ANSI.sub(b"", dado).decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n")
    return CONTROLE.sub("\N{REPLACEMENT CHARACTER}", texto)


class Console:
    def __init__(self, limite: int):
        self.limite, self.recebidos, self.truncado = limite, 0, False
        self.buf = bytearray()
        self.fim = threading.Event()

    def ler(self, fd: int):
        try:
            while dado := os.read(fd, 65536):
                self.recebidos += len(dado)
                livre = self.limite - len(self.buf)
                if livre > 0:
                    self.buf += dado[:livre]
                if len(dado) > max(livre, 0):
                    self.truncado = True   # continua drenando para o convidado não travar no serial
        except OSError:
            pass
        finally:
            self.fim.set()


def marcadores(texto: str, nonce: str) -> list[list[str]]:
    pref = f"VZ13|{nonce}|"
    out = []
    for linha in texto.split("\n"):
        if linha.startswith(pref):
            partes = linha[len(pref):].split("|", 2)
            if len(partes) == 3:
                out.append([p[:2000] for p in partes])
    return out


def passos_de(marc: list[list[str]]) -> list[dict]:
    out = []
    for tipo, chave, valor in marc:
        m = re.fullmatch(r"(\S+) rc=(\d+) s=(\d+)", valor) if (tipo, chave) == ("passo", "fim") else None
        if m:
            out.append({"nome": m[1], "rc": int(m[2]), "segundos": int(m[3])})
    return out


def sonda_de(marc: list[list[str]]) -> dict:
    d: dict = {}
    for tipo, chave, valor in marc:
        if tipo == "sonda":
            d.setdefault(chave, []).append(valor)
    return {k: v[0] if len(v) == 1 else v for k, v in d.items()}


# ---------------------------------------------------------------- host

def sha256(caminho) -> str:
    h = hashlib.sha256()
    with open(caminho, "rb") as f:
        for bloco in iter(lambda: f.read(1 << 22), b""):
            h.update(bloco)
    return h.hexdigest()


def estado_base() -> dict:
    st = os.stat(BASE)
    return {"sha256": sha256(BASE), "tamanho": st.st_size, "modo": oct(st.st_mode & 0o7777),
            "uid": st.st_uid, "gid": st.st_gid, "mtime_ns": st.st_mtime_ns}


def base_conferida() -> dict:
    est = estado_base()
    if est["uid"] or est["gid"] or int(est["modo"], 8) & 0o222:
        raise Recusa("imagem-base desprotegida (dono ou modo)")
    if est["sha256"] != BASE_SHA256 or est["tamanho"] != BASE_TAMANHO:
        raise Recusa("imagem-base diverge do SHA-256 homologado")
    return est


def exigir_de_root(caminho: Path):
    """O arquivo e cada diretório acima: dono root, sem escrita para grupo/outros, sem link."""
    p = caminho
    while True:
        st = os.lstat(p)
        if stat.S_ISLNK(st.st_mode) or st.st_uid != 0 or st.st_mode & 0o022:
            raise Recusa(f"instalação adulterada ou fora do lugar: {p}")
        if p == p.parent:
            return
        p = p.parent


def exigir_instalacao():
    """Só a conta dedicada executa, e só a cópia de root (o repositório nunca roda aqui)."""
    if pwd.getpwuid(os.getuid()).pw_name != CONTA or os.geteuid() != os.getuid():
        raise Recusa(f"rode pela conta dedicada: sudo -n -u {CONTA} /usr/local/libexec/accio-vizin/vizin-sandbox ...")
    for f in (Path(__file__).resolve(), AQUI / "roteiro.sh"):
        exigir_de_root(f)


def ler_tar(destino: Path, prazo_s: float | None = None) -> dict:
    """codigo.tar vem pelo stdin (nada de caminho), inteiro dentro do prazo; só cabeçalho ustar e
    tamanho são conferidos. Quem chama já tem a trava: um remetente lento não segura outra execução."""
    fd = sys.stdin.fileno()
    if os.isatty(fd):
        raise Recusa("envie o tar pelo stdin")
    fim = time.monotonic() + (ENTRADA_PRAZO_S if prazo_s is None else prazo_s)

    def ler(n: int) -> bytes:
        while True:
            resta = fim - time.monotonic()
            if resta <= 0 or not select.select([fd], [], [], resta)[0]:
                raise Recusa(f"entrada incompleta após {ENTRADA_PRAZO_S if prazo_s is None else prazo_s} s")
            if PARAR.is_set():
                raise Recusa("interrompido durante o recebimento da entrada")
            return os.read(fd, n)

    h, total = hashlib.sha256(), 0
    with open(destino, "xb") as f:
        cab = b""
        while len(cab) < 512 and (b := ler(512 - len(cab))):
            cab += b
        if len(cab) < 512 or cab[257:262] != b"ustar":
            raise Recusa("stdin não é um arquivo tar (cabeçalho ustar ausente)")
        bloco = cab
        while bloco:
            total += len(bloco)
            if total > CODIGO_TAR_MAX:
                raise Recusa(f"tar acima do teto de {CODIGO_TAR_MAX >> 20} MiB")
            h.update(bloco)
            f.write(bloco)
            bloco = ler(1 << 20)
    return {"sha256": h.hexdigest(), "bytes": total}


def registrar(evento: dict):
    try:
        fd = os.open(REGISTRO, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o644)
    except OSError:
        return
    os.fchmod(fd, 0o644)   # o umask 077 da execução não pode esconder o registro do mantenedor
    with os.fdopen(fd, "a") as f:
        f.write(json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                            "uid": os.environ.get("SUDO_UID"), **evento}, ensure_ascii=True) + "\n")


def travar():
    import fcntl
    fd = os.open(TRAVA, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return None
    return fd


def qemus_da_conta() -> list[int]:
    out = []
    for p in Path("/proc").iterdir():
        try:
            if p.name.isdigit() and p.stat().st_uid == os.getuid() and os.readlink(p / "exe") == QEMU:
                out.append(int(p.name))
        except OSError:
            pass
    return out


def varrer_restos() -> list[str]:
    """Sob a trava: nenhuma instância desta conta pode estar viva nem deixar arquivos."""
    removidos = []
    for pid in qemus_da_conta():
        os.kill(pid, signal.SIGKILL); removidos.append(f"qemu:{pid}")
    for d in TRABALHO.iterdir():
        shutil.rmtree(d, ignore_errors=True); removidos.append(f"dir:{d.name}")
    return removidos


def ambiente_host() -> dict:
    """Quem roda o QEMU e o que essa conta alcança no host."""
    eu = pwd.getpwuid(os.getuid())
    mant = os.environ.get("SUDO_UID")
    casa_mant = pwd.getpwuid(int(mant)).pw_dir if mant and mant.isdigit() else None
    grupos = sorted({g for g in os.getgroups()} - {os.getgid()})
    return {"conta": eu.pw_name, "uid": eu.pw_uid, "grupos_extras": grupos,
            "uid_mantenedor": int(mant) if mant and mant.isdigit() else None,
            "casa_mantenedor_legivel": bool(casa_mant) and os.access(casa_mant, os.R_OK | os.X_OK),
            "base_gravavel": os.access(BASE, os.W_OK)}


def _preparar_filho(fsize: int):
    libc = ctypes.CDLL(None, use_errno=True)
    libc.prctl(1, signal.SIGKILL)          # PR_SET_PDEATHSIG: o QEMU morre junto com este processo
    os.nice(10)
    resource.setrlimit(resource.RLIMIT_FSIZE, (fsize, fsize))   # teto rígido do overlay
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def montar_iso(codigo_tar: Path, dir_: Path):
    raiz = dir_ / "iso-raiz"
    raiz.mkdir()
    shutil.move(codigo_tar, raiz / "codigo.tar")
    r = subprocess.run([XORRISO, "-as", "mkisofs", "-quiet", "-r", "-V", "VZCR13", "-o", str(dir_ / "midia.iso"),
                        str(raiz)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    shutil.rmtree(raiz)
    if r.returncode:
        raise RuntimeError(f"xorriso falhou: {r.stderr[-300:]}")


def executar(params: dict[str, str], lim: dict, codigo_tar: Path | None = None, pid_arquivo: Path | None = None) -> dict:
    """Uma instância, do provisionamento ao descarte. Devolve resultado, console saneado e argv."""
    dir_ = Path(tempfile.mkdtemp(prefix="i-", dir=TRABALHO))
    nonce = secrets.token_hex(16)
    params = {**params, "nonce": nonce, "passo-tempo": str(lim["passo_tempo_s"])}
    r: dict = {"instancia": dir_.name, "limites": lim, "motivo_fim": None, "erros": []}
    console = Console(lim["console_max_bytes"])
    proc, argv, pico = None, [], 0
    t0 = time.monotonic()
    try:
        if codigo_tar is not None:
            params["midia-sha256"] = sha256(codigo_tar)
            montar_iso(codigo_tar, dir_)
            r["midia"] = {"sha256_codigo_tar": params["midia-sha256"]}
        subprocess.run([QEMU_IMG, "create", "-q", "-f", "qcow2", "-F", "qcow2", "-b", BASE, str(dir_ / "disco.qcow2")],
                       check=True, capture_output=True)
        creds = credenciais(params)
        for i, c in enumerate(creds):
            (dir_ / f"cred-{i}").write_text(c)
        argv = qemu_argv(dir_, codigo_tar is not None, len(creds), lim)
        r["argv"] = verificar_argv(argv)
        if not r["argv"]["ok"]:
            raise RuntimeError(f"linha de comando do QEMU fora da política: {r['argv']}")
        fsize = (lim["disco_max_mib"] + 512) << 20
        proc = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=open(dir_ / "qemu.err", "wb"), cwd=dir_, close_fds=True,
                                preexec_fn=lambda: _preparar_filho(fsize))
        if pid_arquivo:
            pid_arquivo.write_text(str(proc.pid))
        r["qemu_uid"] = os.stat(f"/proc/{proc.pid}").st_uid
        threading.Thread(target=console.ler, args=(proc.stdout.fileno(),), daemon=True).start()
        while True:
            time.sleep(1)
            if proc.poll() is not None:
                r["motivo_fim"] = "desligou" if proc.returncode == 0 else f"qemu-saiu-{proc.returncode}"; break
            if PARAR.is_set():
                r["motivo_fim"] = "interrompido"; break
            pico = max(pico, (dir_ / "disco.qcow2").stat().st_blocks * 512)
            if pico > lim["disco_max_mib"] << 20:
                r["motivo_fim"] = "limite-disco"; break
            if time.monotonic() - t0 > lim["tempo_s"]:
                r["motivo_fim"] = "timeout"; break
        r["disco_pico_bytes"] = pico
    except Exception as e:   # falha do orquestrador: descarta do mesmo jeito
        r["motivo_fim"] = r["motivo_fim"] or "falha-orquestrador"
        r["erros"].append(f"{type(e).__name__}: {str(e)[:300]}")
    finally:
        r["segundos"] = round(time.monotonic() - t0, 1)
        if proc is not None:
            if proc.poll() is None:
                proc.kill()
            proc.wait(30)
            console.fim.wait(10)
            proc.stdout.close()
            err = (dir_ / "qemu.err").read_bytes()[-2000:] if (dir_ / "qemu.err").exists() else b""
            if err.strip():
                r["qemu_stderr"] = sanear(err)
        shutil.rmtree(dir_, ignore_errors=True)
        r["descarte"] = {"qemu_encerrado": proc is None or proc.poll() is not None,
                         "diretorio_removido": not dir_.exists()}
        r["descarte"]["ok"] = all(r["descarte"].values())
    texto = sanear(bytes(console.buf))
    r["console"] = {"bytes_recebidos": console.recebidos, "truncado": console.truncado}
    r["marcadores"] = marcadores(texto, nonce)
    r["passos"] = passos_de(r["marcadores"])
    return {"resultado": r, "console": texto, "argv": argv}


# ---------------------------------------------------------------- homologação

def tar_sintetico(destino: Path, arquivos: dict[str, str]) -> Path:
    import io, tarfile
    with tarfile.open(destino, "w", format=tarfile.USTAR_FORMAT) as t:
        for nome, conteudo in arquivos.items():
            dado = conteudo.encode()
            info = tarfile.TarInfo(nome); info.size = len(dado); info.mode = 0o644
            t.addfile(info, io.BytesIO(dado))
    return destino


def linhas_passos(passos: list[tuple[str, str]]) -> str:
    return "".join(f"{n}\t{c}\n" for n, c in passos)


def queda(params: dict, lim: dict, codigo: Path, apos_s: int) -> dict:
    """Mata o orquestrador (SIGKILL num processo filho que roda a instância) e confere que o QEMU
    morreu junto (PR_SET_PDEATHSIG) e que a varredura seguinte apaga o que sobrou."""
    pidf = TRABALHO.parent / "queda.pid"
    pidf.unlink(missing_ok=True)
    t0 = time.monotonic()
    filho = os.fork()
    if filho == 0:
        try:
            executar(params, lim, codigo, pid_arquivo=pidf)
        finally:
            os._exit(0)
    time.sleep(apos_s)
    qpid = int(pidf.read_text()) if pidf.exists() else None
    vivo_antes = qpid is not None and Path(f"/proc/{qpid}").exists()
    os.kill(filho, signal.SIGKILL)
    os.waitpid(filho, 0)
    for _ in range(50):
        if not (qpid and Path(f"/proc/{qpid}").exists()):
            break
        time.sleep(0.2)
    morreu = vivo_antes and not Path(f"/proc/{qpid}").exists()
    sobras = [d.name for d in TRABALHO.iterdir()]
    restos = varrer_restos()
    pidf.unlink(missing_ok=True)
    return {"instancia": sobras[0] if sobras else None, "motivo_fim": "queda-do-orquestrador",
            "segundos": round(time.monotonic() - t0, 1), "qemu_vivo_antes": vivo_antes,
            "qemu_morreu_com_o_orquestrador": morreu, "sobras_antes_da_varredura": len(sobras),
            "varridos": restos, "marcadores": [], "passos": [],
            "descarte": {"ok": morreu and not any(TRABALHO.iterdir())}, "erros": []}


def homologar(codigo_main: Path, lim_base: dict) -> dict:
    tmp = Path(tempfile.mkdtemp(prefix="h-", dir=TRABALHO.parent))
    sent = "vz13-sentinela-" + secrets.token_hex(8)
    rodadas: dict[str, dict] = {}
    pacotes: dict[str, dict] = {}
    mini = lambda: tar_sintetico(tmp / f"mini-{secrets.token_hex(3)}.tar", {"LEIAME.txt": "caso sintético da homologação CR.1.3\n"})
    base = {"deps": DEPS_IMAGEM, "path": PATH_IMAGEM}

    def rodar(rotulo, params, codigo=None, lim=None):
        if PARAR.is_set():
            r = {"instancia": None, "motivo_fim": "nao-iniciada", "marcadores": [], "passos": [],
                 "descarte": {"ok": True}, "erros": ["interrompido antes de começar"]}
        else:
            print(f"homologar: {rotulo}", file=sys.stderr)
            pac = executar({**base, **params}, {**lim_base, **(lim or {})}, codigo)
            r = pac["resultado"]
            pacotes[rotulo] = {"console": pac["console"], "argv": pac["argv"]}
        rodadas[rotulo] = r
        return r

    base_inicial = estado_base()
    a = rodar("1-persistencia-escreve", {"modo": "sonda", "sentinela-escrever": sent})
    b = rodar("2-persistencia-procura", {"modo": "sonda", "sentinela-procurar": sent})
    t = rodar("3-timeout", {"modo": "executar", "passos": linhas_passos([("trava", "sleep 86400")])}, mini(), {"tempo_s": 90})
    f = rodar("4-falha-no-passo", {"modo": "executar", "passos": linhas_passos([("falha", "echo falhando; exit 7")])}, mini())
    d = rodar("5-limite-disco", {"modo": "executar", "passos": linhas_passos([("disco", "head -c 4G /dev/urandom > grande.bin")])},
              mini(), {"disco_max_mib": 768})
    if PARAR.is_set():
        q = rodar("6-queda-do-orquestrador", {})
    else:
        print("homologar: 6-queda-do-orquestrador", file=sys.stderr)
        q = rodadas["6-queda-do-orquestrador"] = queda(
            {**base, "modo": "executar", "passos": linhas_passos([("trava", "sleep 86400")])}, lim_base, mini(), 45)
    bat = rodar("7-bateria-offline", {"modo": "executar", "passos": linhas_passos(BATERIA)}, codigo_main)
    base_final = estado_base()
    shutil.rmtree(tmp, ignore_errors=True)

    def m(r, tipo, chave):
        return [v for t_, c, v in r["marcadores"] if (t_, c) == (tipo, chave)]

    sa = sonda_de(a["marcadores"])
    passos_bat = {p["nome"]: p["rc"] for p in bat["passos"]}
    chk = {
        "isolamento: linha de comando do QEMU sem rede, dispositivos do host, canais ou pastas compartilhadas":
            all(r.get("argv", {}).get("ok") for k, r in rodadas.items() if not k.startswith("6-")),
        "isolamento: convidado só com loopback, sem PCI de rede/USB": sa.get("net-ifaces", "").split() == ["lo"]
            and sa.get("pci-rede") == "0" and sa.get("pci-usb") == "0" and sa.get("usb-dispositivos") == "0",
        "isolamento: sem Guest Agent e sem porta virtio-serial": sa.get("guest-agent-bin") == "ausente"
            and sa.get("guest-agent-unit") != "active" and sa.get("virtio-ports") == "0",
        "isolamento: sem pastas compartilhadas e só o disco descartável": sa.get("montagens-compartilhadas") == "0"
            and sa.get("blocos", "").count("disk") == 1,
        "credenciais: nenhuma credencial na imagem nem no ambiente": sa.get("credenciais") == "0" and sa.get("env-sensivel") == "0",
        "privilégio: accio-test sem sudo e sem grupos privilegiados": "not allowed" in sa.get("sudo", "")
            and sa.get("grupos-privilegiados") == "0",
        "host: QEMU roda como a conta dedicada, nunca root nem o mantenedor":
            all(r.get("qemu_uid") == os.getuid() != 0 for k, r in rodadas.items() if not k.startswith("6-")),
        "persistência: instância A gravou as sentinelas": m(a, "sentinela", "escritas") == ["8"],
        "persistência: instância B não encontra nenhuma sentinela": m(b, "sentinela", "locais-encontrados") == ["0"]
            and m(b, "sentinela", "conteudo-encontrado") == ["0"],
        "tempo: passo travado encerrado pelo timeout do host": t["motivo_fim"] == "timeout" and not t["passos"],
        "falha: passo com erro relatado e instância desligada": f["motivo_fim"] == "desligou"
            and [(p["nome"], p["rc"]) for p in f["passos"]] == [("falha", 7)],
        "disco: crescimento acima do limite encerra a instância": d["motivo_fim"] == "limite-disco",
        "falha: queda do orquestrador derruba o QEMU e a varredura apaga as sobras":
            q.get("qemu_morreu_com_o_orquestrador") is True and q["descarte"]["ok"] is True,
        "descarte: QEMU encerrado e diretório da instância removido em todas as rodadas":
            all(r["descarte"]["ok"] for r in rodadas.values()),
        "bateria: typecheck, unitários, build e integração passaram offline":
            passos_bat == {"typecheck": 0, "unitarios": 0, "build": 0, "integracao": 0},
        "bateria: dependências da imagem iguais ao package-lock do código": m(bat, "deps", "lock") == ["igual"],
        "base: SHA-256, dono e modo idênticos antes e depois": base_inicial == base_final,
    }
    resumo = {
        "sentinela_sha256": hashlib.sha256(sent.encode()).hexdigest(), "base": {"antes": base_inicial, "depois": base_final},
        "rodadas": {k: {c: r.get(c) for c in ("instancia", "motivo_fim", "segundos", "disco_pico_bytes", "qemu_uid",
                                               "passos", "descarte", "qemu_morreu_com_o_orquestrador", "erros")}
                    for k, r in rodadas.items()},
        "sonda": sa, "verificacoes": chk, "aprovado": all(chk.values()),
    }
    return {"homologacao": resumo,
            "rodadas": {k: {"resultado": rodadas[k], **pacotes.get(k, {})} for k in rodadas}}


# ---------------------------------------------------------------- CLI

def veredito(cmd: str, res: dict, base_inalterada: bool, passos_pedidos: list[str] | None = None) -> dict:
    """Separa o que aconteceu com os testes, com a instância, com o descarte e com a base."""
    if cmd == "homologar":
        descarte_ok = all(r["descarte"]["ok"] for r in res["rodadas"].values())
        execucao, codigo = ("aprovada", SUCESSO) if res["aprovado"] else ("reprovada", FALHA)
    else:
        descarte_ok = bool(res.get("descarte", {}).get("ok"))
        motivo = res.get("motivo_fim")
        passos = res.get("passos") or []
        if motivo == "interrompido":
            execucao, codigo = "interrompido", INTERROMPIDO
        elif motivo == "timeout":
            execucao, codigo = "timeout", TIMEOUT
        elif motivo == "limite-disco":
            execucao, codigo = "limite-disco", LIMITE_DISCO
        elif motivo != "desligou":
            execucao, codigo = "falha-da-instancia", FALHA_INSTANCIA
        elif ["caso", "preparado", "nao"] in (res.get("marcadores") or []):
            execucao, codigo = "falha-na-preparacao", FALHA_PREPARACAO
        elif cmd == "executar" and ([p["nome"] for p in passos] != passos_pedidos or any(p["rc"] for p in passos)):
            execucao, codigo = "falha-nos-testes", FALHA_TESTES
        else:
            execucao, codigo = "sucesso", SUCESSO
    if not descarte_ok:
        codigo = DESCARTE_FALHOU
    if not base_inalterada:
        codigo = BASE_ALTERADA
    return {"execucao": execucao, "descarte": "ok" if descarte_ok else "falhou",
            "base": "inalterada" if base_inalterada else "ALTERADA", "codigo": codigo}


def executar_pedido(pedido: dict) -> tuple[int, dict]:
    os.umask(0o077)
    for s_ in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(s_, lambda *_: PARAR.set())
    ctypes.CDLL(None).prctl(1, signal.SIGTERM)    # se o sudo morrer, este processo recebe TERM e descarta
    os.environ["PATH"] = "/usr/bin:/bin"
    entrada = Path(tempfile.mkdtemp(prefix="e-", dir=CASA))
    log = {"op": pedido["cmd"], "limites": pedido["limites"]}
    if "passos" in pedido:
        log["passos"] = [n for n, _ in pedido["passos"]]
    try:
        fd = travar()                     # antes de ler a entrada: um remetente lento não segura a fila
        if fd is None:
            registrar({**log, "fim": "ocupado"})
            return OCUPADO, {"erro": "outra execução da Accio Sandbox (Vizin) em andamento"}
        tar = None
        if pedido["cmd"] in ("executar", "homologar"):
            tar = entrada / "codigo.tar"
            log["codigo_tar"] = ler_tar(tar)
        antes = base_conferida()
        restos = varrer_restos()
        if PARAR.is_set():
            registrar({**log, "fim": "interrompido-antes-da-vm"})
            return INTERROMPIDO, {"erro": "interrompido antes de subir a VM"}
        registrar({**log, "inicio": True, "base_sha256": antes["sha256"], "restos_removidos": len(restos)})
        if pedido["cmd"] == "homologar":
            corpo = homologar(tar, pedido["limites"])
            res = corpo["homologacao"]
        else:
            params = {"deps": DEPS_IMAGEM, "path": PATH_IMAGEM,
                      "modo": "sonda" if pedido["cmd"] == "sonda" else "executar"}
            if "passos" in pedido:
                params["passos"] = linhas_passos(pedido["passos"])
            corpo = executar(params, pedido["limites"], tar)
            res = corpo["resultado"]
        depois = estado_base()
        corpo["base"] = {"antes": antes, "depois": depois, "inalterada": antes == depois, "sha256_homologado": BASE_SHA256}
        corpo["host"] = ambiente_host()
        corpo["restos_removidos_no_inicio"] = restos
        v = corpo["veredito"] = veredito(pedido["cmd"], res, corpo["base"]["inalterada"],
                                         [n for n, _ in pedido.get("passos", [])])
        registrar({**log, "fim": res.get("motivo_fim") or v["execucao"], "veredito": v,
                   "base_sha256_depois": depois["sha256"],
                   "passos_rc": [[p["nome"], p["rc"]] for p in res.get("passos") or []]})
        return v["codigo"], corpo
    finally:
        shutil.rmtree(entrada, ignore_errors=True)


def main(argv=None) -> int:
    instalado = Path(__file__).resolve().parent == Path("/usr/local/libexec/accio-vizin")
    try:
        if instalado:
            exigir_instalacao()
        args = parser().parse_args(argv)
        pedido = normalizar(args)
        if args.cmd == "argv":     # só monta e confere a linha de comando; nada é executado
            d = TRABALHO / "i-exemplo"
            params = {"modo": "executar", "nonce": "0" * 32}
            if pedido.get("passos"):
                params["passos"] = linhas_passos(pedido["passos"])
            a = qemu_argv(d, True, len(credenciais(params)), pedido["limites"])
            print(json.dumps({"argv": a, "verificacao": verificar_argv(a), "credenciais": credenciais(params)}))
            return 0
        if args.somente_validar:
            print(json.dumps(pedido, ensure_ascii=True))
            return 0
        if args.cmd == "estado":
            print(json.dumps({"limites": LIMITES, "minimos": MINIMOS, "codigo_tar_max_mib": CODIGO_TAR_MAX >> 20,
                              "base": {"caminho": BASE, "sha256": BASE_SHA256, "tamanho": BASE_TAMANHO},
                              "instalado": instalado,
                              "qemu_ativos": len(qemus_da_conta()) if instalado else None,
                              "restos": len(list(TRABALHO.iterdir())) if instalado else None}))
            return 0
        if not instalado:
            exigir_instalacao()
        rc, corpo = executar_pedido(pedido)
    except Recusa as e:
        if instalado:
            op = (argv if argv is not None else sys.argv[1:])[:1]
            registrar({"op": op[0] if op and op[0] in ("estado", "sonda", "executar", "homologar", "argv") else "?",
                       "recusa": str(e)[:200]})
        print(f"vizin-sandbox: recusado: {e}", file=sys.stderr)
        return RECUSA
    json.dump(corpo, sys.stdout, ensure_ascii=True)
    sys.stdout.write("\n")
    return rc


if __name__ == "__main__":
    sys.exit(main())
