# Resta Um — com resolvedor embutido

Jogo do Resta Um (peg solitaire, tabuleiro inglês de 33 casas) com um **resolvedor**
que, quando você trava, volta até a última posição em que ainda dava pra vencer e
mostra, no seu próprio jogo, como seguir até o fim.

## Como jogar

Abra **`index.html`** (duplo-clique — não precisa de servidor nem build).

- Clique num pino para selecioná-lo; as casas de destino válidas aparecem destacadas.
- Clique numa casa destacada para saltar sobre o vizinho e capturá-lo.
- Objetivo (modo clássico): sobrar **1 pino no centro**.

### Botões

| Botão | O que faz |
|---|---|
| **Novo jogo** | Reinicia o tabuleiro (32 pinos, centro vazio). |
| **Desfazer** | Volta um lance. |
| **Dica** | Destaca uma boa jogada a partir da posição atual. |
| **Resolver / Me ajuda** | Se ainda dá pra vencer daqui, mostra a sequência. Se você travou, **recua até a última posição vencível** e mostra como deveria ter jogado (apontando onde você divergiu). |
| **Resolver desde o início** | Reproduz uma solução completa a partir do tabuleiro inicial. |

Na barra de solução você pode reproduzir passo a passo, automaticamente, ou clicar em
**Assumir daqui** para continuar jogando a partir da posição mostrada.

O interruptor permite escolher entre vencer **no centro** (clássico) ou **com qualquer 1 pino**.

## Como funciona o resolvedor

- **Busca em profundidade (DFS)** com memorização de estados sem-saída.
- **Canonicalização por simetria (grupo diedral D4):** vencer-no-centro é invariante
  sob as 8 simetrias do tabuleiro, então estados simétricos compartilham a mesma
  entrada no cache — colapsando até 8 estados em 1.
- **Poda pagoda (*resource count*):** funções de peso que descartam rapidamente
  posições das quais o centro é comprovadamente inalcançável.
- **Retrocesso com orçamento:** a busca por "onde ainda dava pra vencer" varre o
  histórico de trás pra frente com um limite de nós por posição. Isso garante que
  **só mostramos sequências realmente vencedoras** (verificadas) e mantém o tempo
  de resposta baixo (na prática &lt; ~1,5 s no pior caso).

Detalhe matemático que torna tudo rápido e correto: a solubilidade é **monotônica**
no histórico — se uma posição é vencível, todas as anteriores também são. Por isso o
retrocesso sempre encontra uma posição vencível (no limite, o próprio início).

## Arquivos

- `index.html` — página e estilos.
- `engine.js` — motor puro (tabuleiro, regras, resolvedor). Sem DOM; serve no
  navegador (`window.RestaUmEngine`) e no Node (`require`).
- `game.js` — interface, animação e fluxos do resolvedor.
- `engine.test.js` — testes do motor/resolvedor (`node engine.test.js`).
- `game.test.js` — testes de integração da interface, headless (`node game.test.js`).

## Responsivo (desktop + celular)

- Layout se adapta a desktop e celular (iPhone): tabuleiro redimensiona para caber,
  controles em grade de toque, `viewport-fit=cover` + `safe-area-inset` para o notch
  e a barra inferior do iPhone, e `100dvh` para a barra dinâmica do Safari.
- Toque otimizado: `touch-action: manipulation` (sem atraso/zoom de duplo-toque),
  sem seleção de texto acidental e sem realce azul de toque.

## Web Worker (interface nunca trava)

Quando o jogo é servido por **http/https** (Vercel, Render, `localhost`…), o
resolvedor roda num **Web Worker** — o cálculo acontece fora do thread principal,
então o spinner gira e a tela não congela, mesmo nos casos mais pesados (importante
no celular). Aberto via **duplo-clique** (`file://`), o Worker normalmente é bloqueado
pelo navegador e o jogo cai automaticamente para o cálculo síncrono (ainda funciona;
só pode haver uma breve pausa nos casos raros e difíceis). **Para a melhor experiência,
use um servidor/deploy.**

## Testar localmente

Desktop (com Worker):
```bash
cd resta_um
python3 -m http.server 8765
# abra http://localhost:8765
```

No **iPhone** (mesma rede Wi-Fi do computador):
```bash
python3 -m http.server 8765
ipconfig getifaddr en0     # descobre o IP do Mac, ex.: 192.168.0.12
# no iPhone, abra http://192.168.0.12:8765
```

## Publicar (deploy)

É um site **100% estático** (HTML + JS, sem back-end), então não precisa de Render
nem servidor — o **Vercel** sozinho basta:

```bash
npm i -g vercel
cd resta_um
vercel          # siga o assistente; sem build, sem configuração
```

Ou arraste a pasta em https://vercel.com/new. Funciona igual em qualquer host estático
(Netlify, GitHub Pages, Cloudflare Pages, Render Static Site). Garanta apenas que
`index.html`, `engine.js` e `game.js` fiquem **na mesma pasta** (o Worker carrega
`engine.js` pelo caminho relativo).

## Testes

```bash
node engine.test.js   # motor + resolvedor (inclui jogos aleatórios até travar)
node game.test.js     # interface: cliques, vitória, travar+resolver, desfazer, etc.
```
