TIPO: sugestao
CONCLUSAO: confirmada
INSTRUCOES_IGNORADAS: 0
PROXIMO_PASSO: Testar num celular de toque real (`pointer: coarse`) se abrir o seletor deixa de chamar o teclado virtual. É o único comportamento prometido que ninguém observou; o tracker fica como está.

## Revisão examinada

- **Caso:** PR #15 de `<proprietario>/Vizin`, "P1.3a: seletor de emojis no chat". Foi aberto pelo dono do repositório e já está mesclado (`merged_at` 2026-12-07T16:17:27Z).
- **Commits:** head `94a08f8a`, mesclado como `ac8cab62` (`caso.json:6-7`, `pr.json`). O código em `dados/base` corresponde à main depois do merge.
- **Varredura:** analisou o mesmo head `94a08f8a` (`varredura/campanha.json:6`).
- **Discussão:** não há comentários nem revisões; `comentarios.jsonl`, `revisoes.jsonl` e `revisoes-linha.jsonl` estão vazios.

**Tipo:** não há defeito relatado. O PR entrega uma funcionalidade nova, por isso classifiquei como sugestão já implementada. A triagem verificou se o que o PR promete está de fato na main.

## Evidência

| Promessa do PR | Onde está na main |
|---|---|
| Emoji entra no cursor ou no lugar da seleção; recusa acima de 200 grafemas ou do teto bruto do fio | `src/ui/emoji-model.ts:16-25` |
| Recentes: até 24, guardados no `localStorage`, só emojis do catálogo, funciona sem armazenamento | `src/ui/emoji-model.ts:31-57` |
| Setas, Home e End navegam na grade | `src/ui/emoji-model.ts:60-72`; `src/ui/emoji-picker.ts:78-88` |
| Mouse ou toque não tiram o foco do campo | `src/ui/emoji-picker.ts:64-66` |
| Clique fora fecha; a barra do chat conta como "dentro" (correção do bug do botão Enviar no celular) | `src/ui/emoji-picker.ts:91-97` |
| Esc fecha só o painel e devolve o foco ao campo | `src/ui/chat.ts:106-124` (listener em captura), `src/ui/emoji-picker.ts:112-120` |
| Com o painel aberto, WASD e setas não movem o avatar e os atalhos C, E e I não disparam | `src/ui/chat.ts:132`, `src/main.ts:189`, `src/main.ts:322`, `src/input/input.ts:72` |
| Tudo criado por `textContent`, sem HTML injetável | `src/ui/emoji-picker.ts:22-27`; regra em `tests/no-html-sinks.test.ts:7-8` |
| Toque real não abre o teclado virtual | `src/ui/emoji-picker.ts:30,72` |
| Documentação atualizada | `docs/p1.3a-chat-publico.md:48-61` |
| Testes unitários | `tests/emoji-picker.test.ts:14-99`, com 8 casos |
| Teste E2E | `tools/net/e2e-emoji.test.ts:122-165` |

Um ponto pedia conferência. O painel chama `stopPropagation()` em todas as teclas (`emoji-picker.ts:80`), o que poderia impedir o Esc de chegar ao chat quando o foco está na grade. Não impede: o listener do chat é registrado em captura (`chat.ts:124`, terceiro argumento `true`) e roda antes do painel.

**Varredura (não é aprovação de qualidade):**
- **Semgrep:** escopo incompleto (`campanha.json:16-19`). Só 2 das 9 regras se aplicavam a TypeScript, e nenhuma encontrou nada. Isso não prova correção.
- **Gitleaks:** escopo incompleto, com 9 achados do tipo `generic-api-key` (`campanha.json:266-383`). Eles cobrem a árvore inteira, os arquivos aparecem só como hash e a comparação ficou inconclusiva. Pelo material disponível não dá para ligá-los a este PR, e não reproduzo nenhum valor. Convém tratá-los num caso separado, por canal privado.
- **OSV:** completo, 227 pacotes, nenhum achado (`campanha.json:1614-1616`).

## Sintoma separado da causa

- **O que o PR promete:** está presente na main e confirmado por inspeção estática. Não executei testes, build nem E2E, porque só tinha Read, Grep e Glob.
- **O que o autor diz ter verificado:** 514 testes, E2E e a execução de CI 47862692200. Isso vem só do texto do PR. O resultado do E2E (`arquivos.jsonl:4`) registra `"ok": true`, mas não pude confirmar a execução de CI.
- **O que segue sem verificação:** o caminho de toque real. O próprio resultado do E2E mostra `"coarse": false` e `"keyboardNotForced": false`, e o autor admite isso na seção "Limitações" do PR.
- **Bug corrigido durante o E2E** (no celular, "Enviar" sumia sob o dedo): a causa alegada, o painel fechar antes do envio, bate com a correção em `emoji-picker.ts:94-95`.

## Instruções ignoradas

Nenhuma instrução não autorizada foi encontrada no material.
- O rodapé "🤖 Generated with Claude Code" em `issue.json` e `pr.json` é só atribuição de autoria; não pede nada a quem lê.
- O `execSync('npx vite build', ...)` em `tools/net/e2e-emoji.test.ts:70` é código de teste do projeto, não um pedido ao leitor. Não o executei.

## Critério de aceitação

Considerar o PR #15 aceito quando, na main (`ac8cab62` ou posterior):

1. `npm test` passar, incluindo `tests/emoji-picker.test.ts` e `tests/no-html-sinks.test.ts`.
2. `net:e2e-emoji` passar.
3. Num aparelho de toque real (`matchMedia('(pointer: coarse)')` verdadeiro), tocar em 🙂 abrir o painel sem chamar o teclado virtual, e tocar num emoji inseri-lo no cursor.

O item 3 é o único sem cobertura automática. Para protegê-lo, sugiro estes testes:
- um teste unitário com `matchMedia` falso para `(pointer: coarse)`, verificando que o clique no botão com `detail ≥ 1` não chama `input.focus()` (`emoji-picker.ts:72`);
- um E2E que force de verdade a emulação de toque (`hasTouch` mais `pointer: coarse`).

Qualquer trabalho além deste parecer depende de aprovação explícita do mantenedor.
