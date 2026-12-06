/** Emite um token de admissão `v1.<id>.<exp>.<sig>` (ver server/src/admission.ts). */
export function mint(secret: string, id: string, exp: number): string;
