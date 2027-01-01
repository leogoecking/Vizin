# Vizin

**Colaí na resenha. O mundo do seu jeito.**

A Vizin é um mundo virtual social em pixel art isométrica: um espaço urbano e acolhedor para conversar, explorar e se expressar com seu avatar.

**[Jogar a alpha experimental](https://colai.vizin.workers.dev/)**

![Tela de entrada da Vizin](docs/imagens/entrada.png)

![A Resenha, com visitantes conectados](docs/imagens/resenha.png)

## O que já dá para fazer

- Entrar como visitante com nickname, declaração de maioridade e aceite dos termos.
- Conversar no chat público, usar emojis e silenciar mensagens no próprio navegador.
- Personalizar o avatar, caminhar pela Resenha e sentar nos móveis disponíveis.
- Explorar offline quando quiser jogar sem outras pessoas.

A alpha é experimental e destinada a maiores de 18 anos. O nickname não é reservado: ele é exclusivo na sala enquanto você está conectado e durante a janela de reconexão. Seu nickname e sua aparência são lembrados neste navegador; ao limpar seus dados ou trocar de dispositivo, não há recuperação de identidade. Leia os [termos](public/alpha/termos.html), a [privacidade](public/alpha/privacidade.html) e as [regras](public/alpha/regras.html).

## Áudio da Resenha

No build que inclui a SX.1.1, abra **Áudio** e escolha **Ativar** para ouvir a estação **Lo-fi da Resenha** e escolher entre 4 ambientes reais (**Chuva**, **Cafeteria**, **Noite** e **Lareira**), de forma independente. Nada de áudio é baixado antes da ativação (**0 B** iniciais; catálogo sob demanda de ~5,1 MB no total). O mixer lembra estação, ambiente, volumes e mudo neste navegador. Os créditos e as permissões estão no [manifesto de áudio](public/audio/ASSETS.json).

## Tecnologia

Cliente em TypeScript, Vite e PixiJS; servidor em Cloudflare Workers, Durable Objects e D1. A lógica do mundo e do avatar é independente do renderizador. Consulte a [arquitetura](docs/architecture.md), as [decisões técnicas](docs/adr/README.md) e o [roadmap](docs/roadmap.md).

## Executar localmente

Requisitos: Node.js 26 ou superior e npm.

```sh
npm ci
npm run dev
```

Abra `http://localhost:5173` para explorar offline. Para executar visitantes e multiplayer com Worker e D1 locais, siga o [guia de contribuição](CONTRIBUTING.md#ambiente-de-desenvolvimento).

## Licenciamento

A Vizin tem regras distintas para arte, áudio, marca e código. Na dúvida sobre um arquivo, vale a primeira linha da tabela que o descreve.

| Parte | Licença | O que inclui |
|---|---|---|
| **Arte e recursos gráficos** | **Todos os direitos reservados** (`LicenseRef-Vizin-AllRightsReserved`) | `assets/` inteiro (imagens, paletas, catálogos de arte e salas); os desenhos e paletas que geram a arte em código: `tools/art/urban/`, `tools/art/env/`, `tools/art/ramps.ts`, `tools/samples/` e `src/render/art/`; imagens em `docs/` (capturas, pranchas e evidências visuais) |
| **Áudio da Resenha** | **CC0-1.0**, **Public Domain** e **CC-BY-4.0** por arquivo | [Manifesto por arquivo](public/audio/ASSETS.json) em `public/audio/`, com origem, créditos, atribuição e permissões |
| **Marca e identidade visual** | **Uso reservado** | O nome "Vizin", o slogan "Colaí na resenha. O mundo do seu jeito.", logotipos e a identidade visual descrita no [Art Bible](docs/art-bible.md) |
| **Código-fonte** | **[GNU AGPL-3.0-only](LICENSE)** | Todo o resto: `src/` (exceto `src/render/art/`), `server/`, `tests/`, `itests/`, `bench/`, `tools/` (exceto as pastas de arte acima), configurações e o texto da documentação |

**Executar e testar com a arte existente.** Mesmo com a arte reservada, qualquer pessoa pode clonar este repositório ou fazer fork dele com os recursos gráficos e usá-los para **executar, testar, depurar e preparar contribuições para a Vizin**, localmente ou na CI do próprio fork, inclusive gerando builds e capturas de tela para issues e PRs. Sem autorização por escrito do proprietário, não é permitido: publicar ou distribuir os recursos gráficos fora de forks deste repositório; usá-los em outro projeto, jogo ou serviço acessível a terceiros; ou criar obras derivadas da arte que não sejam contribuições à Vizin. Quem publicar um serviço baseado no código precisa trocar a arte e a identidade.

**Marca, respeitando a AGPL.** Conforme a seção 7(e) da AGPL-3.0, a licença do código não concede direitos sobre o nome, o logotipo ou a identidade visual. A reserva da marca **não restringe** os direitos que a AGPL dá sobre o código: usar, estudar, modificar e redistribuir o código, manter avisos de autoria, identificadores e referências técnicas ao nome no código, e dizer com precisão que um trabalho é "baseado na Vizin". O que fica reservado é apresentar um projeto, fork ou serviço como a Vizin oficial, ou usar o nome, o logotipo e a identidade visual para identificá-lo.

**Rede (AGPL, seção 13).** Quem rodar uma versão **modificada** do código como serviço acessível pela rede precisa oferecer aos usuários o código-fonte dessa versão, sob a AGPL-3.0-only.

**Contribuições** entram sob a AGPL-3.0-only, com o [Certificado de Origem do Desenvolvedor](CONTRIBUTING.md#certificado-de-origem-do-desenvolvedor-dco) (`Signed-off-by` em cada commit, conferido pela CI). Arte para a Vizin só com combinação prévia ([CONTRIBUTING](CONTRIBUTING.md#arte-e-identidade)).

Este resumo não substitui o texto da [licença](LICENSE).

## Contribuir

Sugestões e contribuições são bem-vindas. Leia o [guia de contribuição](CONTRIBUTING.md), incluindo testes e DCO. Para relatar uma vulnerabilidade, siga [SECURITY.md](SECURITY.md) sem abrir uma issue pública.
