// P1.5b — poses sentadas da arte "urban", desenhadas pixel a pixel.
//
// Só a parte de baixo muda ao sentar: quadril, coxas, canelas e pés. Cabeça, tronco, braços e
// acessórios ficam exatamente como no quadro-chave em pé (o tronco é rígido; a respiração do
// sentado é o mesmo meio pixel de `idle`). Cada peça com parte de baixo (corpo, calças e
// tênis) tem aqui a sua arte própria para as duas poses e as duas vistas desenhadas (SE e NE;
// SW e NW saem por espelho, como em pé).
//
// Pivô do quadril: a linha y = HIP_ROW (45) do quadro 48×64, coluna 24, é a linha de contato das
// nádegas com o assento. O renderer põe essa linha na altura declarada do assento (`height`, em
// px de mundo acima do chão), sobre o ponto `hip` do tile; os pés ficam onde a pose os põe.
//
// - `sit`    (cadeira, joelho a 90°): sofá, poltrona, banco, banqueta e cadeira da estação. As
//   coxas vêm para a frente no colo (linhas 44–48) e as canelas caem até o chão (linha 61).
// - `sitLow` (assento baixo, joelhos para cima): puff e rede. As coxas sobem até o joelho
//   (linha 43), logo abaixo da barra do topo, e os pés ficam recolhidos perto do corpo.
//
// Os mapas usam letras de região; cada material (pele, jeans, jogger) as traduz para as letras
// da legenda (tools/art/urban/legend.ts), como `legs(near, far)` em bottoms.ts:
//   K contorno · 1 luz (topo das coxas) · 2 base · 3 sombra · 4 profunda · 5 barra/punho
import { kf } from './legend';

/** Linha de contato do quadril com o assento (ver o cabeçalho). */
export const HIP_ROW = 45;
/** Coluna do pivô (a mesma do pivô dos pés, 24). */
export const HIP_COL = 24;
/** A parte de baixo das peças com arte sentada começa nesta linha (a cintura). */
export const LOWER_FROM = 42;

export type SitPose = 'sit' | 'sitLow';

// ---------------------------------------------------------------- mapas de região (x0 = 12)

// SE, cadeira: cintura e quadril (42–43), colo com as coxas vindo para a frente e para a direita
// da tela (44–47), a dobra do joelho (48) e as canelas caindo lado a lado até a barra (56–57).
const SIT_SE = [
  /* 42 */ '.....K222222222222K.......',
  /* 43 */ '.....K222222322223KK......',
  /* 44 */ '.....K1111111111112KK.....',
  /* 45 */ '.....K111111111111112KK...',
  /* 46 */ '.....K2222222222222212K...',
  /* 47 */ '......K33333333322222K....',
  /* 48 */ '.......KKKKKKKK3222K22K...',
  /* 49 */ '..............K3222K322K..',
  /* 50 */ '..............K3222K322K..',
  /* 51 */ '..............K3222K322K..',
  /* 52 */ '..............K3122K432K..',
  /* 53 */ '..............K3222K432K..',
  /* 54 */ '..............K3222K432K..',
  /* 55 */ '..............K3222K433K..',
  /* 56 */ '..............K5555K555K..',
  /* 57 */ '..............K5555K555K..',
];

/** Linha de um mapa por segmentos: [início relativo a x0 = 12, texto]. */
const seg = (...parts: Array<[number, string]>) => {
  const w = Math.max(...parts.map(([i, t]) => i + t.length));
  const r = Array.from({ length: w }, () => '.');
  for (const [i, t] of parts) [...t].forEach((c, k) => { r[i + k] = c; });
  return r.join('');
};

// SE, baixo: joelhos para cima, à direita da barra do topo (40–43), coxas subindo do quadril,
// canelas descendo inclinadas para trás (os pés ficam perto do corpo) até a barra (51–52).
const LOW_SE_FROM = 40;
const LOW_SE = [
  /* 40 */ seg([20, 'KKKK']),
  /* 41 */ seg([19, 'K1111K']),
  /* 42 */ seg([5, 'K222222222222K11112K']),
  /* 43 */ seg([5, 'K2222223222222222223K']),
  /* 44 */ seg([5, 'K222222222222K32223K']),
  /* 45 */ seg([6, 'K3333333333KK3222K322K']),
  /* 46 */ seg([7, 'KKKKKKKKKK'], [17, 'K3222K322K']),
  /* 47 */ seg([17, 'K3222K322K']),
  /* 48 */ seg([16, 'K3222K322K']),
  /* 49 */ seg([16, 'K3222K432K']),
  /* 50 */ seg([16, 'K4322K432K']),
  /* 51 */ seg([16, 'K5555K555K']),
  /* 52 */ seg([16, 'K5555K555K']),
];

// NE (costas), cadeira: o quadril apoia no assento e as coxas vão para longe (para cima e para a
// direita na tela); os joelhos aparecem à direita do quadril (40–43) e as duas canelas pendem do
// lado de lá do assento (a de perto mais à direita e mais baixa), até a barra (51–53). Desenhadas
// inteiras: quem as esconde, onde for o caso, é a frente do móvel (encosto, lateral da banqueta).
const SIT_NE_FROM = 40;
const SIT_NE = [
  /* 40 */ seg([19, 'KKKKK']),
  /* 41 */ seg([18, 'K11112K']),
  /* 42 */ seg([5, 'K222222222222K11112223K']),
  /* 43 */ seg([5, 'K2222223222222222222223K']),
  /* 44 */ seg([4, 'K222222222222222233K3222K']),
  /* 45 */ seg([4, 'K3222222222222234K'], [21, 'K3222K']),
  /* 46 */ seg([5, 'KK33333333333KK'], [21, 'K3222K']),
  /* 47 */ seg([7, 'KKKKKKKKKK'], [16, 'K322KK3222K']),
  /* 48 */ seg([16, 'K322KK3222K']),
  /* 49 */ seg([16, 'K322KK3222K']),
  /* 50 */ seg([16, 'K432KK4322K']),
  /* 51 */ seg([16, 'K555KK4322K']),
  /* 52 */ seg([16, 'K555KK5555K']),
  /* 53 */ seg([21, 'K5555K']),
];

// NE (costas), baixo: o quadril afunda e os joelhos aparecem por cima, à direita.
const LOW_NE_FROM = 40;
const LOW_NE = [
  /* 40 */ seg([19, 'KKK']),
  /* 41 */ seg([18, 'K112K']),
  /* 42 */ seg([5, 'K222222222222K11223K']),
  /* 43 */ seg([5, 'K2222223222222222234K']),
  /* 44 */ seg([4, 'K2222222222222222334K']),
  /* 45 */ seg([4, 'K322222222222222334K']),
  /* 46 */ seg([5, 'KK33333333333333KK']),
  /* 47 */ seg([7, 'KKKKKKKKKKKKK']),
];

// ---------------------------------------------------------------- materiais

type Material = Record<string, string>;
const SKIN: Material = { 1: 's', 2: 'S', 3: 'T', 4: 'U', 5: 'T' };
const DENIM: Material = { 1: 'j', 2: 'J', 3: 'L', 4: 'M', 5: 'M' };
const JOGGER: Material = { 1: 'o', 2: 'O', 3: 'P', 4: 'Q', 5: 'Q' };

const paint = (rows: string[], from: number, m: Material, detail?: (y: number, row: string) => string) =>
  rows.map((r, j) => {
    const out = [...r].map((ch) => m[ch] ?? ch).join('');
    return detail ? detail(from + j, out) : out;
  });
const at = (s: string, i: number, ch: string) => (s[i] === '.' || s[i] === 'K' ? s : s.slice(0, i) + ch + s.slice(i + 1));

// detalhes de cada material sobre o mapa: costura e bolso do jeans, cordão e punho canelado do jogger
const jeansDetail = (y: number, r: string) => (y === 43 ? at(at(r, 12, 'M'), 11, 'L') : y === 46 ? at(r, 9, 'L') : r);
const joggerDetail = (y: number, r: string) => {
  if (y === 42) return [...r].map((c, i) => (c === 'O' ? (i % 2 ? 'Q' : 'P') : c)).join('').replace(/^(.{12})[PQ]/, '$1X');
  if (y === 43) return at(r, 12, 'X');
  return r.replace(/Q/g, (_, i: number) => (y % 2 && i % 2 ? 'P' : 'Q'));
};

const MAPS = {
  sit: { SE: { rows: SIT_SE, from: LOWER_FROM }, NE: { rows: SIT_NE, from: SIT_NE_FROM } },
  sitLow: { SE: { rows: LOW_SE, from: LOW_SE_FROM }, NE: { rows: LOW_NE, from: LOW_NE_FROM } },
};
const lower = (pose: SitPose, m: Material, detailSE?: (y: number, row: string) => string) => {
  const { SE, NE } = MAPS[pose];
  return { SE: [kf(SE.from, paint(SE.rows, SE.from, m, detailSE))], NE: [kf(NE.from, paint(NE.rows, NE.from, m))] };
};

export const lowerBody = (pose: SitPose) => lower(pose, SKIN);
export const lowerJeans = (pose: SitPose) => lower(pose, DENIM, jeansDetail);
export const lowerJoggers = (pose: SitPose) => lower(pose, JOGGER, joggerDetail);

// ---------------------------------------------------------------- tênis sentados

// SE cadeira: os dois pés no chão, lado a lado, bicos para a direita (o lado do olhar).
const SNEAK_SIT_SE = kf(58, [
  /* 58 */ '.............KPOOQKKPPQPK..',
  /* 59 */ '.............KPOOOOPKPPPQPK',
  /* 60 */ '.............KYXXXXXKYXXXXK',
  /* 61 */ '..............KKKKKKKKKKKK.',
]);
// SE baixo: pés recolhidos, perto do corpo, sob os joelhos.
const SNEAK_LOW_SE = kf(53, [
  /* 53 */ seg([15, 'KPOOQOKPPQPK']),
  /* 54 */ seg([15, 'KPOOOOPKPPPQK']),
  /* 55 */ seg([15, 'KYXXXXXKYXXXK']),
  /* 56 */ seg([16, 'KKKKKKKKKKKK']),
]);
// NE baixo: as solas aparecem à direita do quadril, sob os joelhos.
const SNEAK_LOW_NE = kf(44, [
  /* 44 */ seg([22, 'KYK']),
  /* 45 */ seg([21, 'KYYK']),
  /* 46 */ seg([22, 'KK']),
]);

// NE cadeira: os calcanhares dos dois tênis sob as canelas (o de perto mais baixo).
const SNEAK_SIT_NE = kf(52, [
  /* 52 */ seg([15, 'KPOOPK']),
  /* 53 */ seg([15, 'KYXXYK'], [20, 'KPOOOPK']),
  /* 54 */ seg([16, 'KKKK'], [20, 'KPOOOQK']),
  /* 55 */ seg([20, 'KYXXXYK']),
  /* 56 */ seg([21, 'KKKKK']),
]);

export const sneakers = (pose: SitPose) => (pose === 'sit' ? { SE: [SNEAK_SIT_SE], NE: [SNEAK_SIT_NE] } : { SE: [SNEAK_LOW_SE], NE: [SNEAK_LOW_NE] });
