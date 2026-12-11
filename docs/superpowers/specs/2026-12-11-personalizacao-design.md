# Personalização da Ilha Dinâmica — design

Data: 2026-12-11 · Status: rascunho para aprovação

## Intenção (o porquê)

A extensão vai para o GitHub para **outras pessoas** instalarem. Hoje ela é "do autor":
assinatura `@rvieira00` fixa no código, um único mascote (Grumete) e configurações só pela
janela de preferências escondida no app Extensões. O objetivo é **dar liberdade ao usuário**:
escolher o próprio nome, o personagem e as opções da ilha por um app visível no menu de
aplicativos — e polir dois comportamentos (prévia de notificação no hover e Suspender visível).

## Metas

1. **Prévia de notificação no hover** — ao passar o mouse sobre uma notificação na ilha,
   ela vira uma prévia completa (título e corpo inteiros, imagem, ações). Ao tirar o mouse,
   a notificação some.
2. **Suspender visível** junto de Reiniciar e Desligar, reconhecível.
3. **Nome de exibição** escolhido pelo usuário, no lugar de `@rvieira00`; pedido já na
   instalação, antes de reiniciar a sessão; mudável depois pelo app.
4. **Mais personagens** além do Grumete, com arte livre da web, + **"usar minha própria
   imagem"** (PNG/SVG do computador).
5. **App "Personalizar Ilha"** com ícone no menu de apps: nome, personagem, e todas as
   opções que já existem.

## Não-metas

- Personagens de franquias/marcas (Pikachu, Mario etc.): **proibido** — repositório público,
  risco de DMCA. Só arte própria ou com licença livre compatível.
- Reescrever o Grumete ou dar aos personagens novos o mesmo nível de animação desenhada.
- Loja/download de personagens pela internet dentro do app.
- Mudar o comportamento de toasts que não são notificações (OSD, IA, bateria, timer).

## Anti-metas (falhou mesmo que "funcione")

- Exigir reiniciar para trocar nome ou personagem depois da instalação.
- Prévia de hover que esconde os botões de uma notificação que pede resposta
  (ex.: permissão do Claude) — isso hoje é protegido e deve continuar.
- Arte sem licença registrada no repositório.
- Quebrar compatibilidade com GNOME Shell 46 (Ubuntu 24.04) ou 50/51.

## Restrições

- GNOME Shell 46, 50, 51; Wayland e X11; GJS/ESM; prefs em GTK4 + libadwaita **1.5**
  (Ubuntu 24.04) — nada de widgets Adw ≥ 1.6 (ex.: `Adw.ButtonRow`, `Adw.ToggleGroup`).
- Na **primeira** instalação em Wayland o Shell só carrega a extensão após sair/entrar na
  sessão; até lá `gnome-extensions prefs` não funciona.
- Python 3.12+ nos helpers.
- Licença do projeto: GPL-3.0-or-later. Arte importada precisa ser CC0, CC-BY 4.0 ou
  CC-BY-SA 4.0 (esta é compatível só no sentido CC-BY-SA → GPLv3).

## Abordagens consideradas (personagens)

| | Como | Trade-off |
|---|---|---|
| A. Originais em Cairo (como o Grumete) | desenhar cada um em código, com humores | expressivo, mas lento; nada da web |
| B. Arte livre da web (SVG CC0/CC-BY) | pacote de SVGs animado por transformações | muitas opções rápido; menos expressivo; exige créditos |
| **C. B + imagem própria** ✅ | B + o usuário escolhe qualquer PNG/SVG | liberdade total; um pouco mais de trabalho no app |

**Escolhida: C** (pelo usuário), por entregar liberdade sem risco legal. Grumete continua
como personagem padrão.

Para o app, a alternativa considerada foi um app GTK separado; descartada porque o
`prefs.js` (Adw) já existe — vira o app com um lançador `.desktop`.

## Design

### 1. Prévia de notificação no hover (`lib/island.js`, `views/toast.js`)

- Vale **só para toasts criados por `services/notifications.js`** (notificações de apps).
  Atenção: `kind: 'banner'` também é usado por prompts do Claude, IA, bateria, timer,
  sentinela, música, rede e Bluetooth — esses **não mudam**. Marcar os toasts de notificação
  com um campo novo (ex.: `source: 'notification'`) e decidir por ele.
- Independe de `expand-on-hover`: a prévia acontece mesmo com ele desligado (usa o
  `hover-delay` como atraso).
- Mouse que só passa de raspão (sai antes do `hover-delay`) **não** dispensa nada: o banner
  segue o timer normal. Só é dispensado ao sair **depois** que a prévia abriu.
- Notificação **crítica** (`sticky`) não é dispensada ao sair: a prévia fecha e ela volta a
  ficar na ilha até ser respondida/fechada, como hoje. Notificações com botões comuns são
  dispensadas ao sair, como as demais.
- Mouse entra num banner → em vez de expandir a ilha na aba Início, o toast entra em
  **modo prévia**: título sem elipse, corpo completo com quebra de linha (limite de altura
  com rolagem se for enorme), imagem/avatar maior, botões de ação. O timer do toast fica
  pausado.
- Mouse sai (da ilha e da bolha) → o banner é **dispensado** (some com a animação normal);
  continua no histórico da central de notificações (não é marcado como lido/destruído além
  do que já acontece hoje ao sumir).
- O atraso de entrada usa o `hover-delay` existente. Banners com ações continuam sem
  expandir a ilha; na prévia os botões ficam visíveis e clicáveis.
- Toasts não-banner mantêm o comportamento atual.

### 2. Suspender visível (`views/expanded.js`, `tabs/controls.js`)

- Ícone de Suspender passa de `media-playback-pause-symbolic` para
  `weather-clear-night-symbolic` (lua).
- Na aba Controles, os botões de sessão (Bloquear, Suspender, Reiniciar, Desligar) ganham
  rótulo de texto embaixo do ícone. A barra de energia do cabeçalho já tem texto.

### 3. Nome de exibição

- Nova chave GSettings `display-name` (s), default `''`. Vazio → a assinatura não aparece.
- `views/idle.js` e `views/expanded.js` leem a chave e atualizam ao vivo
  (`changed::display-name`); `SIGNATURE` fixo é removido de `lib/utils.js`.
- Formato livre (até 24 caracteres; a interface não força `@`).
- **Na instalação** (`make install`), antes da mensagem de reiniciar: se `display-name`
  estiver vazio e houver terminal/sessão gráfica, abre um campo (`zenity --entry`; se não
  houver zenity, `read` no terminal) e grava com
  `gsettings --schemadir extension/schemas set … display-name`. Depois oferece encerrar a
  sessão (`gnome-session-quit --logout`) para aplicar. Pode ser pulado (`make install
  NAME=…` ou ENTER vazio).

### 4. Personagens (`lib/mascot.js`, `extension/characters/`)

- Pasta `extension/characters/` com `characters.json`:
  `[{id, name, file, author, license, source}]` e os SVGs.
- 6–8 personagens livres baixados de uma fonte com licença verificada (preferência:
  **OpenMoji**, CC BY-SA 4.0, SVGs coloridos — ex.: robô, gato, raposa, pinguim, fantasma,
  alien, sapo, panda). Créditos em `extension/characters/CREDITS.md` e no README.
- Novas chaves: `character` (s, default `'grumete'`), `character-image` (s, caminho de
  imagem própria, default `''`).
- `Mascot` passa a ter dois "corpos": o `PirateArea` atual (Grumete) e um `ImageCharacter`
  (St.Icon/imagem num widget do mesmo tamanho). Os humores do `moodFor()` viram animações
  por transformação: `talk` = balanço suave, `alert` = tremida + pulinho, `happy` = pulo,
  outros = respiração. Pop-in/pop-out e clique ficam iguais.
- Imagem própria: o app **copia** o arquivo para
  `~/.local/share/island-dynamic-linux/character.<ext>` e grava esse caminho, para não
  quebrar se o original for movido. Imagem inválida/ausente → volta ao Grumete.
- Troca de personagem é ao vivo (`changed::character`, `changed::character-image`).
- Textos de interface que dizem "Grumete" de forma genérica passam a dizer "mascote"
  (`prefs.js`, schema summaries); o nome do personagem escolhido aparece onde fizer sentido.

### 5. App "Personalizar Ilha" (`prefs.js`, `.desktop`)

- Arquivo `extension/data/island-dynamic-linux.desktop` instalado por `make install` em
  `~/.local/share/applications/`: Name "Personalizar Ilha", ícone simbólico do sistema,
  `Exec=gnome-extensions prefs dynamic-island@island-dynamic-linux`. Removido no
  `make uninstall`.
- Nova **primeira página "Perfil"** no `prefs.js`:
  - Nome de exibição (Adw.EntryRow) com prévia;
  - Galeria de personagens (Gtk.FlowBox com miniatura + nome, seleção única), incluindo
    "Grumete" (miniatura PNG gerada do desenho Cairo e versionada) e "Minha imagem…"
    (Gtk.FileDialog, filtros PNG/SVG);
  - Interruptor do mascote (move o `enable-mascot` para cá).
- **Boas-vindas**: se `onboarded` (b, nova chave) for falso ao abrir o app, mostra um
  `Adw.StatusPage`/diálogo de boas-vindas pedindo nome e personagem; ao concluir grava
  `onboarded=true`.
- As páginas atuais (Geral, Visual, Atividades) continuam; nada é removido.

## Decidido pelo usuário

- Caminho C para personagens; app com ícone no menu de apps; nome pedido na instalação
  antes de reiniciar e mudável depois; Suspender visível ao lado dos outros; prévia no hover
  com sumiço ao sair.

## Minhas decisões (corrigíveis)

- Nome aplica ao vivo; reinício só na primeira instalação (exigência do Wayland).
- `display-name` vazio esconde a assinatura (o README e o repo seguem com o crédito do autor).
- OpenMoji como fonte da arte; ícone de lua para Suspender; rótulos nos botões de sessão.
- Imagem própria é copiada para a pasta de dados do usuário.
- Prévia no hover só para notificações de apps (marcador próprio), independente de
  `expand-on-hover`; passada de raspão não apaga; críticas não somem ao sair.
- Canal oficial é git + `make install`; zip/EGO funciona sem o ícone no menu.

## Deixado para quem implementa

- Layout exato da prévia (tamanhos máximos, rolagem), curvas/amplitudes das animações por
  humor, qual ícone usar no `.desktop`, escolha final dos 6–8 emojis, como gerar a miniatura
  do Grumete.

## Canais de instalação

- Canal suportado: **`git clone` + `make install`** (o pedido de nome e o `.desktop` só
  existem por aqui). Pelo zip (`make pack`/extensions.gnome.org) a extensão funciona, o nome
  e o personagem são pedidos pelas boas-vindas do app, mas o ícone no menu de apps não é
  criado (regras do EGO). `make pack` passa a incluir `characters/` e `data/`.
- Se o nome já veio da instalação, as boas-vindas do app mostram o nome preenchido e pedem só
  o personagem.

## Validação

- `make check`; teste no Shell 50 headless (harness da memória do projeto) cobrindo hover em
  banner, troca de personagem ao vivo, nome ao vivo, enable/disable; prefs abrindo sem erro.
- Shell 46: verificação contra o código-fonte 46.0 das APIs novas usadas; teste real fica
  com o usuário no PC Ubuntu 24.04.
