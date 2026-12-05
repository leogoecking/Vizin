// Regras de foco do editor (lógica pura, sem DOM), para teclado e leitor de tela.
// O editor redesenha seus controles a cada mudança; cada controle recriado leva uma
// chave estável (data-fk) e um grupo (data-fg) para o foco voltar ao lugar certo.

export interface FocusCandidate {
  key: string;
  group: string | null;
  /** Marcado/selecionado/pressionado (aria-checked, aria-selected, aria-pressed). */
  checked: boolean;
}

/**
 * Onde pôr o foco depois de redesenhar, dado o controle que o tinha:
 * o mesmo controle (mesma chave); senão, o marcado do mesmo grupo; senão, o
 * primeiro do grupo; senão null (o chamador decide o destino padrão).
 */
export function pickFocus(prev: { key: string; group: string | null }, candidates: FocusCandidate[]): string | null {
  if (candidates.some((c) => c.key === prev.key)) return prev.key;
  if (prev.group === null) return null;
  const same = candidates.filter((c) => c.group === prev.group);
  return (same.find((c) => c.checked) ?? same[0])?.key ?? null;
}

/**
 * Armadilha de foco do diálogo: índice do elemento a focar ao apertar Tab
 * (`shift` = Shift+Tab), ou null para deixar o navegador seguir a ordem normal.
 * `index` é a posição do foco atual na lista de focáveis (-1 = fora dela).
 */
export function trapTab(count: number, index: number, shift: boolean): number | null {
  if (count === 0) return null;
  if (index < 0) return shift ? count - 1 : 0;
  if (shift && index === 0) return count - 1;
  if (!shift && index === count - 1) return 0;
  return null;
}
