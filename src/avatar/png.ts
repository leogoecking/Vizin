// Decodificador PNG mínimo e sem dependências (lógica pura). A descompressão
// zlib é injetada: node:zlib nas ferramentas/testes, DecompressionStream no navegador.
// Suporta 8 bits por canal, sem entrelaçamento, tipos de cor 0, 2, 3 (+tRNS), 4 e 6.

export interface DecodedImage {
  width: number;
  height: number;
  /** RGBA 8 bits, sem pré-multiplicação: valores exatos da arte. */
  rgba: Uint8ClampedArray;
  /** Paleta da PNG indexada (tipo 3), se houver: só informativo. */
  palette?: number[];
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export interface PngChunks {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
  idat: Uint8Array;
  plte?: Uint8Array;
  trns?: Uint8Array;
}

export function readChunks(bytes: Uint8Array): PngChunks {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new Error('não é um arquivo PNG');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8;
  let head: Omit<PngChunks, 'idat'> | null = null;
  const idat: Uint8Array[] = [];
  let plte: Uint8Array | undefined;
  let trns: Uint8Array | undefined;
  while (p + 8 <= bytes.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    const data = bytes.subarray(p + 8, p + 8 + len);
    if (data.length !== len) throw new Error(`chunk ${type} truncado`);
    if (type === 'IHDR') {
      head = { width: dv.getUint32(p + 8), height: dv.getUint32(p + 12), bitDepth: data[8], colorType: data[9], interlace: data[12] };
    } else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!head) throw new Error('PNG sem IHDR');
  const total = idat.reduce((s, c) => s + c.length, 0);
  const joined = new Uint8Array(total);
  let o = 0;
  for (const c of idat) { joined.set(c, o); o += c.length; }
  return { ...head, idat: joined, plte, trns };
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Converte os dados descomprimidos (com filtros por linha) em RGBA. */
export function unfilter(h: PngChunks, raw: Uint8Array): DecodedImage {
  if (h.bitDepth !== 8) throw new Error(`profundidade de ${h.bitDepth} bits não suportada (use 8)`);
  if (h.interlace !== 0) throw new Error('PNG entrelaçada não suportada');
  const ch = CHANNELS[h.colorType];
  if (!ch) throw new Error(`tipo de cor ${h.colorType} não suportado`);
  if (h.colorType === 3 && !h.plte) throw new Error('PNG indexada sem PLTE');
  const { width: w, height: hgt } = h;
  const stride = w * ch;
  if (raw.length < (stride + 1) * hgt) throw new Error('dados de imagem incompletos');
  const cur = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  const out = new Uint8ClampedArray(w * hgt * 4);
  for (let y = 0; y < hgt; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch] : 0;
      const b = prev[x];
      const c = x >= ch ? prev[x - ch] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (f !== 0) throw new Error(`filtro PNG ${f} inválido`);
      cur[x] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const s = x * ch;
      switch (h.colorType) {
        case 6: out[o] = cur[s]; out[o + 1] = cur[s + 1]; out[o + 2] = cur[s + 2]; out[o + 3] = cur[s + 3]; break;
        case 2: out[o] = cur[s]; out[o + 1] = cur[s + 1]; out[o + 2] = cur[s + 2]; out[o + 3] = 255; break;
        case 0: out[o] = out[o + 1] = out[o + 2] = cur[s]; out[o + 3] = 255; break;
        case 4: out[o] = out[o + 1] = out[o + 2] = cur[s]; out[o + 3] = cur[s + 1]; break;
        case 3: {
          const i = cur[s];
          out[o] = h.plte![i * 3]; out[o + 1] = h.plte![i * 3 + 1]; out[o + 2] = h.plte![i * 3 + 2];
          out[o + 3] = h.trns && i < h.trns.length ? h.trns[i] : 255;
          break;
        }
      }
    }
    prev.set(cur);
  }
  let palette: number[] | undefined;
  if (h.plte) {
    palette = [];
    for (let i = 0; i < h.plte.length; i += 3) palette.push((h.plte[i] << 16) | (h.plte[i + 1] << 8) | h.plte[i + 2]);
  }
  return { width: w, height: hgt, rgba: out, palette };
}

/** Decodificação síncrona (ferramentas e testes, com zlib do Node). */
export function decodePNG(bytes: Uint8Array, inflate: (data: Uint8Array) => Uint8Array): DecodedImage {
  const h = readChunks(bytes);
  return unfilter(h, inflate(h.idat));
}

/** Decodificação assíncrona no navegador (DecompressionStream 'deflate' = zlib). */
export async function decodePNGAsync(bytes: Uint8Array, inflate: (data: Uint8Array) => Promise<Uint8Array>): Promise<DecodedImage> {
  const h = readChunks(bytes);
  return unfilter(h, await inflate(h.idat));
}
