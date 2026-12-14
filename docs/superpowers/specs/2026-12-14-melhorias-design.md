# Rodada de melhorias (2026-12-14) — desenho

## Intenção
O usuário pediu "melhore muito mais a extensão" e aprovou, de uma lista de ideias:
seções 1 (atividades ao vivo), 2 (interação), 3 (IA), 4 (visual, a critério do
construtor), 5 (base/alcance) e, à parte, um **histórico da área de transferência
igual ao Win+V do Windows**, no estilo da ilha, com **no máximo 7 itens**.
Disse "faça tudo": sem novas rodadas de perguntas.

## Regras que valem para tudo
- Todo recurso novo tem chave GSettings **e** opção no app Personalizar Ilha
  (memória do projeto: "tudo personalizável"). Padrão = ligado, salvo quando
  indicado.
- Compatível com GNOME Shell 46, 50 e 51; nada sai do PC (sem rede nova).
- Teste: lógica pura em `tests/unit`, integração em `tests/shell` (shell headless).
- Cada serviço novo entra em `extension.js` via `make(...)` e limpa tudo no `destroy()`.

## Bloco 1 — Área de transferência (Win+V)
**Abordagens:** (A) ouvir `global.display.get_selection()` sinal `owner-changed`
(CLIPBOARD) e ler o conteúdo nessa hora — escolhida; (B) polling a cada 1 s —
descartada (gasta sempre e perde cópias rápidas).
Colar: (A) clicar/`1`–`7` cola direto no app de antes — escolhida; (B) só copiar.

- Atalho `clipboard-shortcut` = `<Super><Alt>v` (Super+V segue com as notificações).
  Abre a ilha **só com a página do histórico** (solo), mesmo que a aba esteja desligada.
- Aba opcional "Área de transferência" (`clipboard` em `tabs`).
- Até **7** itens; texto, imagem (png, até 8 MB) e arquivos copiados no Nautilus
  (`x-special/gnome-copied-files`). Copiar de novo algo igual **sobe** o item.
- Privacidade: só em memória; ignora conteúdo com `x-kde-passwordManagerHint`
  (KeePassXC, Bitwarden, 1Password…). X por item e "Limpar tudo".
- Colar: guarda a janela focada ao abrir, põe o item na área de transferência,
  fecha, reativa a janela e envia Ctrl+V por teclado virtual
  (`Clutter seat.create_virtual_device`); terminais (por `wm_class`) recebem Ctrl+Shift+V.
- Chaves: `enable-clipboard` (true), `clipboard-shortcut`, `clipboard-paste-on-select`
  (true), `clipboard-copy-toast` (false: aviso discreto ao copiar).

## Bloco 2 — Atividades ao vivo
- **Privacidade:** microfone em uso (streams de gravação do mixer do Shell, como o
  indicador nativo), câmera (indicador do Shell quando existir) e compartilhamento
  de tela/remote access. Ponto laranja (mic), verde (câmera), roxo (tela) na pílula,
  com o nome do app. `enable-privacy`.
- **Próxima reunião:** eventos do calendário que o Shell já sincroniza
  (`DBusEventSource` de `ui/calendar.js`). Atividade a partir de
  `meeting-lead-minutes` (10) antes; aviso a 1 min. Botão **Entrar** quando houver
  link (Meet/Teams/Zoom) no local/descrição — lido via EDS (`gi://ECal`) se
  disponível; senão "Abrir agenda". `enable-meetings`.
- **Progresso de apps (downloads e cópias):** sinal D-Bus
  `com.canonical.Unity.LauncherEntry.Update` (Firefox, Chrome, Nautilus e outros
  enviam progresso por ele) → atividade com ícone do app e anel de progresso.
  Pasta Downloads monitorada para avisar "Download concluído" com
  **Abrir** / **Mostrar na pasta**. `enable-progress`, `download-finished-toast`.
- **Timers:** vários timers simultâneos + cronômetro; Pomodoro "Foco" liga o
  Não perturbe enquanto roda (`timer-focus-dnd`, true).

## Bloco 3 — Interação
- **Prateleira de arquivos:** o GNOME Shell não recebe dados de um arraste vindo
  de apps Wayland nem pode ser origem de arraste para eles — a prateleira por
  arraste é **inviável**. Substituto: arquivos copiados entram no histórico do
  bloco 1 (com ícone e "Abrir"), e a aba Início ganha **Arquivos recentes**
  (`recently-used.xbel` via `Gtk.RecentManager` não existe no Shell → ler o xbel).
- **Gestos:** rolagem horizontal de dois dedos sobre a pílula troca de música
  (`touchpad-swipe-tracks`). Pinça não chega ao ator (o Shell consome) — fora.
- **Ações rápidas:** lista configurável nome + comando + ícone (`quick-actions`,
  `a(sss)`), mostrada como pílulas na aba Controles; roda com `sh -c` (comando do
  próprio usuário).
- **Nota rápida:** cartão de texto na aba Início, salvo em
  `~/.local/share/island-dynamic-linux/note.txt`. `home-note`.

## Bloco 4 — IA
- **Resumo ao terminar:** ao fim de uma sessão do Claude, `git diff --shortstat`
  no diretório da sessão → "Terminou · 4 arquivos (+120 −30)" com botão
  **Ver diff** (abre terminal com `git diff`). Resultado de testes não é
  detectável de forma confiável — fora.
- **Alertas de limite:** aviso ao passar de `ai-usage-alerts` (80 e 95%) por
  janela, uma vez por renovação.
- **Custo estimado do dia** em US$ (preço de API, por modelo) na aba IA.
- **Fila de pedidos:** vários pedidos de permissão mostram "1 de N" e seguem em sequência.

## Bloco 4b — Visual (escolha do construtor)
- Respeitar "reduzir animações" do sistema (molas instantâneas).
- Temas prontos `theme`: clássico, vidro (translúcido com desfoque), contorno
  brilhante, minimalista. Visualizador de áudio fica de fora (CPU constante).

## Bloco 5 — Base
- **i18n:** gettext; msgids continuam em PT-BR, tradução `en` em `po/`;
  `make` compila os `.mo`.
- **CI** GitHub Actions: `make check`, `make test`, testes de shell headless.
- **Exportar/importar** configurações (JSON validado contra o schema).
- **Regras por app** para notificações: silenciar / sempre fixar.
- **Publicação EGO:** revisão de conformidade + `make pack` pronto.
- **Desempenho:** nenhum timer/IO com a ilha ociosa sem atividade.

## Fora de escopo
Visualizador de áudio, pinça, prateleira por arraste (inviável no Shell),
detecção de testes no resumo da IA.
