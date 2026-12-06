# ADR-0001 — Manter PixiJS + TypeScript + Vite e reutilizar o núcleo puro no servidor

**Situação:** Proposta · **Data:** 2026-12-05 · **Fase:** P0.5

## Contexto

As fases P0.1 a P0.4 validaram o cliente:
- **Desempenho:** PixiJS 8 sobre WebGL roda 60 fps com 500 avatares em GPU desktop.
- **Profundidade:** ordenação por *footprint* testada.
- **Avatar:** paletas indexadas, editor e persistência local.
- **Formato de salas:** declarativo, com validação.

Uma decisão de arquitetura das fases anteriores torna isso reaproveitável: `src/core`, `src/world` e `src/avatar` são **puros**, sem PixiJS e sem DOM, e um teste de arquitetura (`tests/depth.test.ts`) garante isso. Esses módulos já contêm:
- colisão, A*, direção e geometria isométrica;
- validação e resolução de salas e as ações de mobiliário;
- validação e saneamento de aparências.

Esse código é justamente o que um servidor autoritativo precisa.

## Decisão

1. **Manter a stack do cliente.** Não há evidência que justifique trocar o motor. As dívidas gráficas conhecidas (D5, D6, D7, D10, D12, D15) são locais e têm caminho de solução dentro do PixiJS.
2. **Um único repositório e um único `package.json`.** O servidor fica em `server/`, com `tsconfig` próprio (tipos do Workers) e configuração do Wrangler. Ele importa diretamente de `src/core`, `src/world` e `src/avatar`.
3. **O protocolo fica num módulo puro novo, `src/net/`,** compartilhado entre cliente e servidor e incluído no teste de arquitetura.
4. **O que for puro e só o servidor usar** (ex.: validação de segmento de movimento) entra em `src/core`, com testes, para o cliente poder prever exatamente o que o servidor vai aceitar.

## Alternativas

- **Separar em pacotes (workspaces) agora:** organiza, mas é refatoração sem necessidade demonstrada. Fica para quando houver um segundo consumidor real.
- **Reescrever a lógica no servidor:** duplicaria regras e criaria divergência entre a previsão do cliente e a validação.
- **Trocar de motor (Phaser, Godot Web, Three.js):** sem ganho demonstrado; perderia o pipeline de arte e os testes.

## Consequências

- A lógica pura precisa continuar determinística e sem dependência de ambiente. `Math.random` só pode ser usado com semente injetada, e nada de `window`, `document` ou `performance` nos módulos puros.
- Os catálogos (JSON) são empacotados no bundle do Worker. Uma mudança de catálogo exige deploy conjunto de cliente e servidor ([ADR-0005](0005-protocolo-versionado.md): o *hello* carrega a versão do catálogo).
- O bundle do servidor deve ficar pequeno. O limite do Worker é 64 MiB e o tempo de *startup* é 1 s, então o servidor não pode importar o renderizador nem as PNGs.
