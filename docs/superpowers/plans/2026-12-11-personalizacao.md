# Personalização da Ilha — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prévia de notificação no hover, Suspender reconhecível, nome de exibição do usuário, personagens livres + imagem própria e um app "Personalizar Ilha" no menu de apps.

**Architecture:** Lógica pura (política de hover, nome, manifesto/resolução de personagem) vai para `lib/profile.js` e `lib/hover.js`, sem imports de St/Shell, testada com `gjs -m`. Comportamento no Shell é testado por um harness headless (Shell 50 isolado + Eval). O app é o `prefs.js` existente com uma página nova "Perfil" e um lançador `.desktop`.

**Tech Stack:** GJS/ESM, St/Clutter, GSettings, GTK4 + libadwaita 1.5, Make, bash, zenity.

**Spec:** `docs/superpowers/specs/2026-12-11-personalizacao-design.md`

## Global Constraints

- GNOME Shell 46, 50 e 51; Wayland e X11. Toda API nova de Shell deve existir em 46.0 e 50 (fonte 46.0: `git clone --depth 1 --branch 46.0 https://gitlab.gnome.org/GNOME/gnome-shell.git`).
- prefs: GTK4 + **libadwaita 1.5** — proibido `Adw.ButtonRow`, `Adw.ToggleGroup`, `Adw.WrapBox`, `Adw.Spinner`, qualquer API ≥ 1.6.
- Python 3.12+ (helpers inalterados).
- Arte importada só CC0, CC-BY 4.0 ou CC-BY-SA 4.0, com autor/licença/fonte em `extension/characters/characters.json` e `CREDITS.md`. Nada de personagens de franquia/marca.
- Textos de interface em PT-BR. UUID `dynamic-island@island-dynamic-linux`; schema `org.gnome.shell.extensions.island-dynamic-linux`.
- Nome de exibição: texto livre, `trim()`, máx. **24** caracteres; vazio → assinatura escondida.
- Trocar nome/personagem aplica ao vivo, sem reiniciar.
- Prévia no hover vale só para toasts com `source: 'notification'`.
- Imagem própria copiada para `${GLib.get_user_data_dir()}/island-dynamic-linux/character.<ext>` (ext `png` ou `svg`).
- Commits em Conventional Commits, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Banner de notificação **com** prévia aberta e mouse indo para o mascote (fora da ilha/bolha) → conta como "saiu": dispensa. Teste em Task 2.
2. Notificação crítica (`sticky`) → prévia fecha ao sair, toast continua. Teste em Task 2.
3. `character-image` apontando para arquivo apagado → cai no Grumete sem erro no log. Teste em Task 5 (unit) e Task 6 (shell).
4. Nome com emoji/acentos ou >24 chars → cortado em 24 *code points* (não quebra surrogate). Teste em Task 4.
5. `make install` rodado sem sessão gráfica (SSH, sem `DISPLAY`/`WAYLAND_DISPLAY`) → cai no `read` do terminal; sem TTY → pula o pedido sem falhar. Verificação em Task 8.

---

## File Structure

| Arquivo | Responsabilidade |
|---|---|
| `tests/unit/run.js` (novo) | runner mínimo `gjs -m`: importa `tests/unit/*.test.js`, conta falhas, `exit(1)` se houver |
| `tests/unit/*.test.js` (novo) | testes das funções puras |
| `tests/shell/run.sh` (novo) | sobe Shell 50 headless isolado com a extensão + helper, roda cada `tests/shell/*.test.js` via Eval |
| `tests/shell/helper@island-dynamic-linux/` (novo) | extensão auxiliar: `global.context.unsafe_mode = true`, `globalThis.__M = Main` |
| `extension/lib/hover.js` (novo) | política de hover de toast |
| `extension/lib/profile.js` (novo) | nome de exibição, manifesto e resolução de personagem |
| `extension/characters/` (novo) | `characters.json`, SVGs, `grumete.png`, `CREDITS.md` |
| `extension/data/island-dynamic-linux.desktop` (novo) | lançador "Personalizar Ilha" |
| `extension/lib/island.js`, `views/toast.js`, `services/notifications.js` | prévia no hover |
| `extension/views/expanded.js`, `tabs/controls.js` | Suspender |
| `extension/views/idle.js`, `lib/utils.js` | nome |
| `extension/lib/mascot.js` | corpo de imagem + troca ao vivo |
| `extension/prefs.js` | página Perfil + boas-vindas |
| `extension/schemas/*.gschema.xml` | chaves novas |
| `Makefile`, `README.md` | instalação, pedido de nome, `make test`, créditos |

---

### Task 1: Harnesses de teste (unit + shell headless)

**Files:**
- Create: `tests/unit/run.js`, `tests/unit/smoke.test.js`
- Create: `tests/shell/run.sh`, `tests/shell/helper@island-dynamic-linux/{metadata.json,extension.js}`, `tests/shell/smoke.test.js`
- Modify: `Makefile` (alvos `test` e `test-shell`), `.gitignore` (nada novo além do que existir)

**Interfaces:**
- Produces:
  - Unit: cada `*.test.js` exporta `export const tests = {'nome': () => {...}}`; o runner expõe `assert(cond, msg)` e `assertEq(a, b, msg)` via `import {assert, assertEq} from './assert.js'` (crie `tests/unit/assert.js`). Rodar: `gjs -m tests/unit/run.js`.
  - Shell: cada `tests/shell/*.test.js` é o corpo de uma expressão JS avaliada no Shell que **retorna a string `'ok'`** ou lança. Dentro dela: `__M` = `Main`; a ilha é `__M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island`. Testes assíncronos: o runner chama Eval, espera `WAIT` ms definidos na 1ª linha do arquivo como `// wait: 1500`, e chama `globalThis.__result` (o teste deve gravar `globalThis.__result = 'ok'|'erro…'`) quando houver `// wait:`.
  - `tests/shell/run.sh [arquivo...]`: sem argumentos roda todos; código de saída ≠ 0 se algum não retornar `ok`.

- [ ] **Step 1:** Escrever `tests/unit/smoke.test.js` com `'runner funciona': () => assertEq(1 + 1, 2)` e um runner que importa dinamicamente todos `*.test.js` da pasta (`Gio.File.enumerate_children`), roda cada teste em try/catch e imprime `ok`/`FAIL nome: msg`.
- [ ] **Step 2:** Rodar `gjs -m tests/unit/run.js` → esperado: `1 passed, 0 failed`, exit 0. Alterar temporariamente para `assertEq(1, 2)` → exit 1; desfazer.
- [ ] **Step 3:** Escrever `tests/shell/run.sh` seguindo a receita da memória do projeto: `XDG_DATA_HOME`/`XDG_CONFIG_HOME`/`XDG_RUNTIME_DIR` temporários (`mktemp -d`), `make install XDG_DATA_HOME=…`, copia o helper para a mesma pasta de extensões, keyfile `[org/gnome/shell] enabled-extensions=['helper@island-dynamic-linux','dynamic-island@island-dynamic-linux']` + `disable-user-extensions=false`, `GSETTINGS_BACKEND=keyfile`, `dbus-run-session -- bash -c 'gnome-shell --headless --wayland --no-x11 --virtual-monitor 1600x900 & …'`; espera `org.gnome.Shell` aparecer no bus (até 20 s); para cada teste chama `gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Eval "$(cat arquivo)"`; esperado `(true, "'ok'")`. Pré-limpa `gschemas.compiled` não é necessário.
- [ ] **Step 4:** `tests/shell/smoke.test.js`: `const isl = …; if (!isl?.actor?.mapped) throw new Error('ilha não visível'); 'ok'`.
- [ ] **Step 5:** Rodar `bash tests/shell/run.sh` → esperado `PASS smoke.test.js`, exit 0.
- [ ] **Step 6:** Makefile: `test:` → `gjs -m tests/unit/run.js`; `test-shell:` → `bash tests/shell/run.sh`. `make test` → exit 0.
- [ ] **Step 7:** Commit `test: add gjs unit runner and headless shell harness`.

---

### Task 2: Prévia de notificação no hover

**Files:**
- Create: `extension/lib/hover.js`, `tests/unit/hover.test.js`, `tests/shell/hover-preview.test.js`
- Modify: `extension/services/notifications.js:107-128` (toast ganha `source: 'notification'`), `extension/lib/island.js` (`_onHoverChanged` ~784-812, `_armToastTimer` ~542, `_nextToast`, `expand`), `extension/views/toast.js` (modo prévia), `extension/stylesheet.css`

**Interfaces:**
- Produces:
  - `export function hoverPolicy(t: object|null): {preview: boolean, dismissOnLeave: boolean}` em `lib/hover.js`: `preview = t?.source === 'notification'`; `dismissOnLeave = preview && !t.sticky`.
  - `ToastView.setPreview(on: boolean): void` — liga/desliga a classe `dil-toast-preview` e o modo expandido do texto.
  - `Island._previewing: boolean` (privado).

- [ ] **Step 1: Unit tests** em `tests/unit/hover.test.js`:
  - `hoverPolicy(null)` → `{preview:false, dismissOnLeave:false}`
  - `hoverPolicy({kind:'banner'})` (sem source, ex.: IA/prompt do Claude) → `{preview:false, dismissOnLeave:false}`
  - `hoverPolicy({kind:'banner', source:'notification'})` → `{preview:true, dismissOnLeave:true}`
  - `hoverPolicy({kind:'banner', source:'notification', sticky:true})` → `{preview:true, dismissOnLeave:false}`
- [ ] **Step 2:** `make test` → FAIL (módulo inexistente).
- [ ] **Step 3:** Implementar `hoverPolicy` em `extension/lib/hover.js`. `make test` → PASS.
- [ ] **Step 4: Shell test** `tests/shell/hover-preview.test.js` (`// wait: 2500`): cria toast `isl.toast({id:'t-prev', kind:'banner', source:'notification', title:'T', subtitle:'x'.repeat(400), duration: 60000, closable:true})`; produz hover real com o **ponteiro virtual** da memória do projeto (`global.stage.context.get_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE)`; `notify_absolute_motion(now, x, y)`) para mover ao centro de `isl.actor`; após `hover-delay`+300 ms verificar: `isl._previewing === true`, `isl._expanded === false`, `isl._views.toast.actor.has_style_class_name('dil-toast-preview')`, subtítulo sem elipse (`_subtitle.clutter_text.ellipsize === Pango.EllipsizeMode.NONE`). Mover o ponteiro para (5, 880); após 600 ms: `isl._toast === null` e o item continua em `services.notifications.items` (crie o toast **via** `NotificationsService._onNotification` com uma `MessageTray.Notification` de uma `MessageTray.Source` de teste, para checar o histórico). Segundo cenário no mesmo arquivo: mesma notificação com `urgency = CRITICAL` → após sair, `isl._toast?.id` ainda é o dela e `_previewing === false`. Terceiro: toast sem `source` (IA) → hover não abre prévia (`_previewing === false`).
- [ ] **Step 5:** `bash tests/shell/run.sh tests/shell/hover-preview.test.js` → FAIL.
- [ ] **Step 6: Implementar.**
  - `notifications.js`: adicionar `source: 'notification'` ao objeto passado a `island.toast`.
  - `island.js` `_onHoverChanged`: se `hovered && !expanded && hoverPolicy(this._toast).preview` → timer com `hover-delay` (independente de `expand-on-hover`) que liga `_previewing = true`, chama `this._views.toast.setPreview(true)`, pausa `_toastTimer`, `relayout()`; **não** chama `expand`. Se `!hovered && this._previewing` → `_previewing = false`, `setPreview(false)`; se `dismissOnLeave` → `dismissToast()`; senão `_armToastTimer()`. Se o mouse sair antes do timer, só cancela o timer (toast segue normal). Para toasts sem prévia, comportamento atual inalterado.
  - `_nextToast`/`expand`/`removeToast`: zerar `_previewing` e `setPreview(false)` quando o toast atual muda.
  - `toast.js` `setPreview(on)`: título e subtítulo `ellipsize = NONE` e `lines` ilimitadas quando `on` (volta para 1/3 linhas quando `off`); subtítulo dentro de rolagem com altura máx. de 260 px (decisão de layout do implementador); imagem/ícone 48 px na prévia. `setToast` sempre reseta para `setPreview(false)`.
  - CSS: `.dil-toast-preview` (largura máx. maior; ex. 420 px — do implementador).
- [ ] **Step 7:** Rodar shell test → PASS; `make test` → PASS; `make check` → `ok`.
- [ ] **Step 8:** Commit `feat(notifications): full preview on hover, dismiss on leave`.

---

### Task 3: Suspender reconhecível

**Files:**
- Modify: `extension/views/expanded.js:80`, `extension/tabs/controls.js:110-117`, `extension/stylesheet.css` (`.dil-action*`)
- Test: `tests/shell/power-buttons.test.js`

**Interfaces:** nenhuma nova.

- [ ] **Step 1: Shell test:** expande `isl.expand('controls', {modal:false})`; percorre os filhos de `.dil-actions` e verifica que existe um com ícone `weather-clear-night-symbolic` e texto visível `Suspender`, e que `Reiniciar`/`Desligar` também têm rótulo; na barra de energia (`_views.expanded._powerBar`) o pill `Suspender` usa `weather-clear-night-symbolic`. Retorna `'ok'`.
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Trocar o ícone de Suspender para `weather-clear-night-symbolic` nos dois lugares. Em `controls.js`, os botões de sessão (Bloquear, Suspender, Reiniciar, Desligar) viram botão vertical ícone + `label(name, 'dil-action-label')`; Captura e Configurações podem ficar só ícone (do implementador manter consistência).
- [ ] **Step 4:** Rodar → PASS; `make check`.
- [ ] **Step 5:** Commit `feat(controls): recognizable suspend with moon icon and labels`.

---

### Task 4: Nome de exibição

**Files:**
- Create: `tests/unit/profile.test.js` (parte do nome), `tests/shell/display-name.test.js`
- Create/Modify: `extension/lib/profile.js`
- Modify: schema (+ `display-name`, `onboarded`), `extension/lib/utils.js:67-68` (remover `SIGNATURE`), `extension/views/idle.js:107`, `extension/views/expanded.js:86`

**Interfaces:**
- Produces:
  - `export const NAME_MAX = 24;`
  - `export function normalizeDisplayName(s: string): string` — `trim()`, corta em 24 code points (`[...s].slice(0, 24).join('')`), remove quebras de linha.
  - Schema: `<key name="display-name" type="s"><default>''</default>` (summary "Nome mostrado na ilha"); `<key name="onboarded" type="b"><default>false</default>`.
  - Views leem `island.settings.get_string('display-name')` e reagem a `changed::display-name`; label oculto quando vazio.

- [ ] **Step 1: Unit tests:** `normalizeDisplayName('  Ana  ')==='Ana'`; `('a\nb')==='a b'`; 30 `x` → 24; `'🦊'.repeat(30)` → 24 emojis inteiros (`[...r].length===24`, sem surrogate solto); `''` → `''`.
- [ ] **Step 2:** `make test` → FAIL. **Step 3:** implementar em `lib/profile.js` (sem imports gi além de nenhum). `make test` → PASS.
- [ ] **Step 4: Shell test:** `set_string('display-name','Teste')` → após 200 ms o label de assinatura do idle tem texto `Teste` e está visível; `set_string('display-name','')` → invisível. Pegar settings por `isl.settings`.
- [ ] **Step 5:** Rodar → FAIL. **Step 6:** implementar views (sempre via `normalizeDisplayName`), remover `SIGNATURE` e seus imports. `grep -rn SIGNATURE extension` → vazio.
- [ ] **Step 7:** Rodar shell test → PASS; `make check`.
- [ ] **Step 8:** Commit `feat: user-chosen display name replaces fixed signature`.

---

### Task 5: Personagens — arte livre, manifesto e resolução

**Files:**
- Create: `extension/characters/characters.json`, `extension/characters/*.svg`, `extension/characters/CREDITS.md`
- Modify: `extension/lib/profile.js`, `tests/unit/profile.test.js`, schema (+ `character`, `character-image`)

**Interfaces:**
- Produces:
  - Manifesto: array de `{id: string, name: string, file: string|null, author: string, license: 'CC0-1.0'|'CC-BY-4.0'|'CC-BY-SA-4.0'|'GPL-3.0-or-later', source: string}`. Primeira entrada sempre `{id:'grumete', name:'Grumete', file:'grumete.png', author:'Renato Vieira', license:'GPL-3.0-or-later', source:'(original)'}` — `grumete.png` só para miniatura no app.
  - `export function parseManifest(text: string): Character[]` — JSON inválido → `[GRUMETE]`; descarta entradas sem `id`/`name`/licença permitida; ids duplicados → mantém a primeira.
  - `export const CUSTOM_ID = 'custom';`
  - `export function resolveCharacter(id: string, customPath: string, manifest: Character[], dir: string, exists: (p: string) => boolean): {type: 'grumete'} | {type: 'image', path: string}` — `custom` + arquivo existe → imagem; id do manifesto com `file` SVG existente → `${dir}/${file}`; qualquer outro caso → `{type:'grumete'}`.
  - Schema: `character` (s, default `'grumete'`), `character-image` (s, default `''`).

- [ ] **Step 1: Unit tests** (`exists` falso/verdadeiro injetado): JSON quebrado → `[grumete]`; entrada com licença `'proprietary'` descartada; `resolveCharacter('robot', '', m, '/d', ()=>true)` → `{type:'image', path:'/d/robot.svg'}`; `('robot', …, ()=>false)` → grumete; `('custom', '/x.png', m, '/d', ()=>true)` → imagem `/x.png`; `('custom', '/apagado.png', …, ()=>false)` → grumete; `('inexistente', …)` → grumete; o `characters.json` real do repositório passa por `parseManifest` sem descartar nada (ler arquivo com `GLib.file_get_contents`).
- [ ] **Step 2:** `make test` → FAIL. **Step 3:** implementar. `make test` → PASS (exceto o do arquivo real).
- [ ] **Step 4: Baixar arte.** Verificar na página oficial a licença atual do OpenMoji (esperado CC BY-SA 4.0) antes de baixar. Baixar 6–8 SVGs coloridos (sugestão: robô 1F916, gato 1F431, raposa 1F98A, pinguim 1F427, fantasma 1F47B, alien 1F47D, sapo 1F438, panda 1F43C) de `https://github.com/hfg-gmuend/openmoji` (pasta `color/svg/`), cada um num diretório próprio temporário, conferir que é SVG puro (sem `<script>`, sem `href` externo) e copiar para `extension/characters/<id>.svg`. Preencher `characters.json` (nomes em PT-BR) e `CREDITS.md` (autor "OpenMoji – the open-source emoji and icon project", licença, link). Se a licença não for uma das permitidas, parar e reportar.
- [ ] **Step 5:** `make test` → PASS inclusive o do arquivo real.
- [ ] **Step 6:** Commit `feat(characters): free-licensed character pack and resolver`.

---

### Task 6: Mascote com corpo de imagem e troca ao vivo

**Files:**
- Modify: `extension/lib/mascot.js`
- Test: `tests/shell/character.test.js`

**Interfaces:**
- Consumes: `parseManifest`, `resolveCharacter`, `CUSTOM_ID` (Task 5).
- Produces: `Mascot.body` (o ator atual: `PirateArea` ou `ImageCharacter`), ambos com `setMood(mood: string)`, `SIZE_W×SIZE_H`, `reactive`, `track_hover`. `ImageCharacter` = `St.Widget` subclass com um `St.Icon({gicon: Gio.FileIcon, icon_size: 72})` centralizado.
- Pasta de personagens: `Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('characters')`.

- [ ] **Step 1: Shell test** (`// wait: 1500`): `settings.set_string('character','robot')` → `mascot.body` é `ImageCharacter` e o gicon aponta para `…/characters/robot.svg`; `set_string('character','custom')` + `character-image` = caminho inexistente → `mascot.body` é `PirateArea`; volta `grumete` → `PirateArea`; mostrar um toast banner e conferir que `mascot.actor.visible` (popIn funciona com o corpo de imagem). Sem `JS ERROR` (capturar via `console.error` monkeypatch no teste).
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3: Implementar.** `Mascot.actor` vira um contêiner fixo (`St.Widget` `SIZE_W×SIZE_H`, BinLayout, `reactive`, recebe o clique e o `addTopChrome`) e `body` é o filho trocável; `_rebuildBody()` em `changed::character`/`changed::character-image`. Humores do `ImageCharacter` por transformação no **filho** (para não brigar com o pop-in/hop do contêiner): `talk` = balanço de rotação ±4°; `alert` = tremida horizontal ±3 px + `_hop()`; `happy` = pulo de escala 1→1.12; demais = respiração de escala 1↔1.03. Animações paradas quando não mapeado (mesmo padrão `notify::mapped` do `PirateArea`).
- [ ] **Step 4:** Rodar → PASS; `bash tests/shell/run.sh` (todos) → PASS; `make check`.
- [ ] **Step 5:** Commit `feat(mascot): pick any character or your own image, live`.

---

### Task 7: App "Personalizar Ilha" — página Perfil e boas-vindas

**Files:**
- Modify: `extension/prefs.js`, schema summaries que dizem "Grumete" (`enable-mascot`, `enable-sentinel`)
- Create: `extension/characters/grumete.png` (miniatura 96×118 do Grumete gerada do desenho Cairo — método do implementador, ex.: renderizar `PirateArea._draw` num `Cairo.ImageSurface` pelo harness)

**Interfaces:**
- Consumes: `normalizeDisplayName`, `NAME_MAX`, `parseManifest`, `CUSTOM_ID` (Tasks 4–5); chaves `display-name`, `onboarded`, `character`, `character-image`, `enable-mascot`.
- Produces: `copyCustomImage(file: Gio.File): string` em `prefs.js` — copia para `${GLib.get_user_data_dir()}/island-dynamic-linux/character.<png|svg>` (sobrescreve, cria a pasta) e retorna o caminho.

- [ ] **Step 1:** Página **Perfil** (primeira, ícone `avatar-default-symbolic`):
  - Grupo "Você": `Adw.EntryRow` "Nome na ilha" com `max_length = NAME_MAX`, grava normalizado em `display-name` no `apply`/`changed` (do implementador); subtítulo explica que vazio esconde.
  - Grupo "Personagem": `Gtk.FlowBox` (seleção única, `max_children_per_line` 4) com cartão miniatura 64 px + nome para cada item do manifesto, mais cartão "Minha imagem…". Selecionar grava `character`. "Minha imagem…" abre `Gtk.FileDialog` (filtro `image/png`, `image/svg+xml`), chama `copyCustomImage`, grava `character-image` e `character='custom'`; se já houver imagem própria, o cartão mostra a miniatura dela.
  - `switchRow(settings,'enable-mascot','Mostrar o mascote', …)` movido de Atividades para cá.
  - Renomear rótulos "Grumete, o piratinha"/"Grumete vigia o sistema"/"Check-up do Grumete" para "mascote" (`'Mascote vigia o sistema'`, `'Check-up do mascote'`).
- [ ] **Step 2:** Boas-vindas: se `onboarded=false`, `window` abre com um `Adw.NavigationPage`/página extra "Boas-vindas" (`Adw.StatusPage` com título "Bem-vindo à Ilha Dinâmica", EntryRow de nome pré-preenchido, a mesma galeria e botão "Começar") — implementação compatível com Adw 1.5 (ex.: `window.add_dialog`? **não** — use `window.push_subpage(page)` de `Adw.PreferencesWindow`, disponível desde 1.0 e não removido em 1.5). "Começar" grava `onboarded=true` e `pop_subpage()`.
- [ ] **Step 3: Verificar** com o app real neste PC (Shell 50, extensão já instalada): `make install && gnome-extensions prefs dynamic-island@island-dynamic-linux` com `onboarded` resetado (`gsettings --schemadir extension/schemas reset … onboarded`). Checklist: boas-vindas aparecem; nome digitado aparece na ilha ao vivo; escolher "Robô" troca o mascote ao vivo; "Minha imagem…" com um PNG copia para a pasta de dados; reabrir o app não mostra boas-vindas. `journalctl --user -b -o cat | grep -i 'ilha\|prefs'` sem erros. Conferir em `gs46` que nenhuma API usada falta em libadwaita 1.5 (lista: EntryRow, FlowBox, FileDialog (GTK 4.10), StatusPage, push_subpage).
- [ ] **Step 4:** `make check`.
- [ ] **Step 5:** Commit `feat(prefs): Perfil page with name, character gallery and welcome`.

---

### Task 8: Instalação — ícone no menu, pedido de nome, docs

**Files:**
- Create: `extension/data/island-dynamic-linux.desktop`, `tools/ask-name.sh`
- Modify: `Makefile` (`install`, `uninstall`, `pack`), `README.md`

**Interfaces:**
- Consumes: chave `display-name`, `normalizeDisplayName` não (o script corta com `cut -c1-24` sobre UTF-8 via `python3 -I -c` ou `awk`; do implementador garantir code points).
- Produces:
  - `.desktop`: `Name=Personalizar Ilha`, `Comment=Nome, personagem e opções da Ilha Dinâmica`, `Exec=gnome-extensions prefs dynamic-island@island-dynamic-linux`, `Icon=preferences-desktop-appearance-symbolic`, `Categories=Settings;GNOME;GTK;`, `Type=Application`.
  - `make install` copia o `.desktop` para `$(DATA_HOME)/applications/` e roda `tools/ask-name.sh $(SRC)/schemas` **se** `NAME` não foi passado; `make install NAME="Fulano"` grava direto. `make uninstall` remove o `.desktop`.
  - `tools/ask-name.sh <schemadir>`: se `display-name` atual não vazio → sai 0; se há sessão gráfica (`$WAYLAND_DISPLAY` ou `$DISPLAY`) e `zenity` → `zenity --entry --title 'Ilha Dinâmica' --text 'Nome que vai aparecer na ilha:'`; senão se `[ -t 0 ]` → `read -r`; senão sai 0 sem perguntar. Grava com `gsettings --schemadir "$1" set org.gnome.shell.extensions.island-dynamic-linux display-name "$nome"`. Depois imprime o aviso de reinício e, se gráfico + zenity, `zenity --question --text 'Sair da sessão agora para ativar a ilha?'` → `gnome-session-quit --logout`.
  - `pack`: adicionar `--extra-source=characters --extra-source=data`.

- [ ] **Step 1:** Escrever o `.desktop` e validar: `desktop-file-validate extension/data/island-dynamic-linux.desktop` → sem erros.
- [ ] **Step 2:** Escrever `tools/ask-name.sh`; `bash -n` e `shellcheck tools/ask-name.sh` (se instalado) limpos.
- [ ] **Step 3: Verificar cenários** numa config isolada (`XDG_CONFIG_HOME=$(mktemp -d) GSETTINGS_BACKEND=keyfile`): (a) `make install NAME="Teste" XDG_DATA_HOME=$tmp` → `gsettings --schemadir … get … display-name` = `'Teste'` e `.desktop` em `$tmp/applications/`; (b) `env -u DISPLAY -u WAYLAND_DISPLAY make install … < /dev/null` → termina com exit 0 sem perguntar; (c) `printf 'Ana\n' | env -u DISPLAY -u WAYLAND_DISPLAY script -qc 'make install …'` → grava `'Ana'`; (d) `make uninstall` remove o `.desktop`; (e) `make pack` gera zip contendo `characters/` e `data/` (`unzip -l`).
- [ ] **Step 4:** README: seção "Personalizar" (app no menu, nome, personagens, imagem própria), passo do nome na instalação, `make test`/`make test-shell`, créditos OpenMoji com link e licença; trocar menções a "Grumete" genéricas por "mascote (Grumete por padrão)".
- [ ] **Step 5:** Quality gate final: `make check && make test && make test-shell` → tudo verde.
- [ ] **Step 6:** Commit `feat(install): app menu launcher, name prompt and docs`.
