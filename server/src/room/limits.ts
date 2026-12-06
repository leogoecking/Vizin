// Token buckets por conexão (orçamento §5). Puro; o estado vive no anexo.
export interface Bucket { rate: number; burst: number }
export interface BucketState { tokens: number; at: number }

/** Consome 1 ficha do balde `key`; false se não houver. Muta `states[key]`. */
export function take(states: Record<string, BucketState>, key: string, b: Bucket, now: number): boolean {
  const s = states[key] ?? { tokens: b.burst, at: now };
  const tokens = Math.min(b.burst, s.tokens + b.rate * Math.max(0, (now - s.at) / 1000));
  if (tokens < 1) { states[key] = { tokens, at: now }; return false; }
  states[key] = { tokens: tokens - 1, at: now };
  return true;
}
