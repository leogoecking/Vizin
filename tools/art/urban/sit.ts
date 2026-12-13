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
// - `sit`    (cadeira): sofá, poltrona, banco, banqueta e cadeira da estação. As coxas vêm para a
//   frente (linhas 44–48), com os joelhos levemente abertos e os pés apoiados separadamente.
// - `sitLow` (assento baixo): puff e rede. Joelhos ligeiramente elevados e separados, canelas
//   curtas e pés recolhidos mais altos que em `sit`, encaixados na borda do puff e sob a rede.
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

// SE, cadeira: cintura e quadril (42–43), coxas separadas vindo para a frente (44–46), joelhos
// abertos (47) e canelas paralelas descendo até as barras (55–56 na distante, 56–57 na próxima).
const SIT_SE = [
  /* 42 */ '.....K222222222222K.......',
  /* 43 */ '.....K222222322223KK......',
  /* 44 */ '.....K11111123111122KKK...',
  /* 45 */ '.....K11111111232111122KK.',
  /* 46 */ '.....K222221122KKK3221122K',
  /* 47 */ '......K33332222K..KK32222K',
  /* 48 */ '.......KKKK3222K....K3222K',
  /* 49 */ '..........K3222K....K3222K',
  /* 50 */ '..........K3122K....K3222K',
  /* 51 */ '..........K3222K....K4322K',
  /* 52 */ '..........K3222K....K4322K',
  /* 53 */ '..........K3222K....K4322K',
  /* 54 */ '..........K3222K....K4332K',
  /* 55 */ '..........K3322K....K5555K',
  /* 56 */ '..........K5555K....K5555K',
  /* 57 */ '..........K5555K..........',
];

/** Linha de um mapa por segmentos: [início relativo a x0 = 12, texto]. */
const seg = (...parts: Array<[number, string]>) => {
  const w = Math.max(...parts.map(([i, t]) => i + t.length));
  const r = Array.from({ length: w }, () => '.');
  for (const [i, t] of parts) [...t].forEach((c, k) => { r[i + k] = c; });
  return r.join('');
};

// SE, baixo: joelhos ligeiramente elevados e abertos (43–46), canelas curtas paralelas (47–52)
// e pés recolhidos mais altos que em `sit`, com folga clara entre as pernas (puff e rede).
const LOW_SE_FROM = 42;
const LOW_SE = [
  /* 42 */ '.....K222222222222KKK....',
  /* 43 */ '.....K111111231111222KK..',
  /* 44 */ '.....K1111111232111122KK.',
  /* 45 */ '.....K22221122KKK3221122K',
  /* 46 */ '......K3332222K..KK32222K',
  /* 47 */ '.......KKK3222K....K3222K',
  /* 48 */ '.........K3122K....K3222K',
  /* 49 */ '.........K3222K....K4322K',
  /* 50 */ '.........K3322K....K5555K',
  /* 51 */ '.........K5555K....K5555K',
  /* 52 */ '.........K5555K..........',
];

// NE (costas), cadeira: o quadril apoia no assento e as coxas vão para longe (para cima e para a
// direita na tela); os joelhos aparecem à direita do quadril (40–43) e as duas canelas pendem do
// lado de lá do assento (a de perto mais à direita e mais baixa), até a barra (51–53). Desenhadas
// inteiras: quem as esconde, onde for o caso, é a frente do móvel (encosto, lateral da banqueta).
const SIT_NE_FROM = 40;
const SIT_NE = [
  /* 40 */ seg([20, 'KKKKK']),
  /* 41 */ seg([19, 'K11112K']),
  /* 42 */ seg([5, 'K222222222222K1111222K']),
  /* 43 */ seg([5, 'K222222322222222222222K']),
  /* 44 */ seg([4, 'K22222222222222233222222K']),
  /* 45 */ seg([4, 'K3222222222222234KK32222K']),
  /* 46 */ seg([5, 'KK333333333333KK'], [23, 'K3222K']),
  /* 47 */ seg([7, 'KKKKKKK'], [14, 'K3222K'], [23, 'K3222K']),
  /* 48 */ seg([14, 'K3222K'], [23, 'K3222K']),
  /* 49 */ seg([14, 'K3222K'], [23, 'K3222K']),
  /* 50 */ seg([14, 'K4322K'], [23, 'K4322K']),
  /* 51 */ seg([14, 'K5555K'], [23, 'K4322K']),
  /* 52 */ seg([14, 'K5555K'], [23, 'K5555K']),
  /* 53 */ seg([23, 'K5555K']),
];

// NE (costas), baixo: quadril apoiado baixo, joelho próximo dobrado à direita com canela curta
// recolhida (46–49); a perna distante fica encoberta pelo tronco/quadril.
const LOW_NE_FROM = 40;
const LOW_NE = [
  /* 40 */ seg([19, 'KKKKK']),
  /* 41 */ seg([18, 'K11112K']),
  /* 42 */ seg([5, 'K222222222222K11122K']),
  /* 43 */ seg([5, 'K2222223222222222222K']),
  /* 44 */ seg([4, 'K222222222222223322222K']),
  /* 45 */ seg([4, 'K322222222222234KK3222K']),
  /* 46 */ seg([5, 'KK33333333333KK'], [21, 'K3222K']),
  /* 47 */ seg([7, 'KKKKKKKKKKK'], [21, 'K4322K']),
  /* 48 */ seg([21, 'K5555K']),
  /* 49 */ seg([21, 'K5555K']),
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

// SE cadeira: solas separadas com leve desnível isométrico (pé distante 1 px acima).
const SNEAK_SIT_SE = kf(57, [
  /* 57 */ seg([20, 'KPPQPK']),
  /* 58 */ seg([10, 'KPOOQK'], [20, 'KPPPPQPK']),
  /* 59 */ seg([10, 'KPOOOOPK'], [20, 'KYXXXXXK']),
  /* 60 */ seg([10, 'KYXXXXXK'], [21, 'KKKKKK']),
  /* 61 */ seg([11, 'KKKKKK']),
]);
// SE baixo: pés recolhidos e mais altos, separados com leve desnível isométrico.
const SNEAK_LOW_SE = kf(52, [
  /* 52 */ seg([19, 'KPPQPK']),
  /* 53 */ seg([9, 'KPOOQK'], [19, 'KPPPPQPK']),
  /* 54 */ seg([9, 'KPOOOOPK'], [19, 'KYXXXXXK']),
  /* 55 */ seg([9, 'KYXXXXXK'], [20, 'KKKKKK']),
  /* 56 */ seg([10, 'KKKKKK']),
]);
// NE baixo: calcanhar do tênis próximo recolhido sob a canela.
const SNEAK_LOW_NE = kf(49, [
  /* 49 */ seg([21, 'KPOOPK']),
  /* 50 */ seg([20, 'KYXXXYK']),
  /* 51 */ seg([21, 'KKKKK']),
]);

// NE cadeira: os calcanhares dos dois tênis sob as canelas (o de perto mais baixo e separado).
const SNEAK_SIT_NE = kf(52, [
  /* 52 */ seg([14, 'KPOOPK']),
  /* 53 */ seg([13, 'KYXXXYK'], [22, 'KPOOOPK']),
  /* 54 */ seg([14, 'KKKKK'], [22, 'KPOOOQK']),
  /* 55 */ seg([22, 'KYXXXYK']),
  /* 56 */ seg([23, 'KKKKK']),
]);

export const sneakers = (pose: SitPose) => (pose === 'sit' ? { SE: [SNEAK_SIT_SE], NE: [SNEAK_SIT_NE] } : { SE: [SNEAK_LOW_SE], NE: [SNEAK_LOW_NE] });
