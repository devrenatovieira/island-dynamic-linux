# Ilha Dinâmica para Linux

Uma **Dynamic Island de verdade para o GNOME** (Shell 46, 50 e 51, Wayland e X11): uma pílula preta no topo da tela que muda de forma com **física de mola**, mostra o que está acontecendo no computador e vira uma central de controle quando você clica.

```
 repouso          atividade ao vivo              aviso (toast)                     expandida
 ╭───────╮     ╭─────────────────────╮ ●    ╭─────────────────────────────╮    ╭───────────────────────────╮
 │ 14:32 │  →  │ ✻  Refatorando API ◌ │   → │ ⓘ  Claude precisa de você   │ →  │ Início ♫ ▦ ⚙ ✻ 🔔 ⏱       │
 ╰───────╯     ╰─────────────────────╯      │    permissão para usar Bash │    │ …a aba escolhida…          │
                                  └ bolha    ╰─────────────────────────────╯    ╰───────────────────────────╯
```

## O que ela faz

| | |
|---|---|
| **Assume o painel do Ubuntu** | Os ícones do canto (Wi-Fi, som, bateria) somem do painel e aparecem na própria pílula, ao lado do relógio; clique neles para abrir os Controles. Ícones de apps da bandeja (e teclado/acessibilidade) vão para a aba Início, e o menu de cada um continua abrindo. O clique no relógio, `Super+V` e o botão direito abrem a **central de notificações e agenda** da ilha (com o calendário do GNOME); `Super+S` abre os Controles. Tudo volta ao normal ao desligar. |
| **Música** | Qualquer player MPRIS (Spotify, YouTube no navegador, VLC, Rhythmbox…). A cada troca de música a pílula mostra primeiro **o nome e o artista** (com o ícone do player) e depois fica com **capa + início do nome + equalizador**. Capa + equalizador animado na pílula; na aba: capa grande, barra de progresso arrastável, aleatório, repetir, volume, troca entre players. O halo da ilha pega a cor da capa. |
| **Apps e janelas** | Dock com favoritos/abertos e **miniaturas ao vivo** de todas as janelas. `Super+Alt+A` abre direto; teclas `1`–`9` pulam para a janela; `Enter` volta para a anterior; botão do meio fecha. |
| **Controles** | Wi-Fi (lista de redes e conexão), Bluetooth (dispositivos com bateria, conectar/desconectar), saída de áudio, volume, brilho, Não perturbe, modo escuro, luz noturna, perfil de energia, captura de tela, bloquear, suspender, desligar. |
| **IA** | **Limites do plano**: uso da janela de **5 horas** e **semanal** do Claude e do Codex, com barra, % e quando renova. Sessões do **Claude Code** ao vivo (trabalhando / ocioso / **aguardando você**), avisos quando um agente termina ou precisa de você, clique para focar o terminal da sessão. **Uso de tokens** de hoje, das últimas 5 h e de 7 dias (com gráfico, modelos e projetos) para Claude Code e Codex. Outras IAs (Codex, Gemini, Aider, OpenCode, Ollama, Cursor, Copilot, Goose, Qwen) são detectadas pelos processos ou reportam pela CLI `island-agent`. |
| **Grumete, o piratinha** | Um personagem original e animado que salta ao lado da ilha a cada aviso: fala e gesticula nas notificações, acena preocupado com um "!" quando algo precisa de você, pula de alegria quando o Claude ou o timer terminam. Pisca, olha em volta e volta para dentro quando o aviso some. Clique nele para abrir o aviso. Dá para desligar nas preferências. |
| **Grumete vigia o sistema** | Avisa quando a memória passa de 90% (e diz qual app está comendo RAM, com botão para fechá-lo), quando um disco está acabando (com "Ver o que ocupa" e "Esvaziar lixeira"), quando o processador ou o SSD esquentam demais, quando um processo trava a CPU por 2 minutos e quando um serviço do sistema falha (com "Ver log"). Não repete o mesmo aviso por 45 min e respeita o Não perturbe (só o crítico passa). `Super+Alt+G`: check-up na hora. |
| **Responder ao Claude** | Pedidos de permissão aparecem na ilha com o comando ou o arquivo: **Permitir**, **Sempre**, **Negar** ou **Terminal**. As perguntas de múltipla escolha do Claude (`AskUserQuestion`) aparecem como lista: clique na opção (ou marque várias e **Enviar**). Responder no terminal também funciona, e o pedido some da ilha. |
| **Todas as notificações** | Todo banner do sistema aparece na ilha, nunca no banner padrão do GNOME: com foto/ícone, **botões de ação** (Aceitar, Responder…) e o X para fechar. Notificações críticas ficam até você agir. Em tela cheia a ilha some, mas aparece rapidinho para mostrar cada aviso. Volume, brilho, carregador, bateria fraca, fones Bluetooth, rede e timer também. |
| **Atividades ao vivo** | Gravação de tela (ponto vermelho + tempo, clique para parar), timer/Pomodoro, agentes de IA, música. Duas atividades ao mesmo tempo: a segunda vira uma **bolha satélite**, como no iPhone. |
| **Início** | Relógio grande, data, bateria com tempo restante, CPU/RAM/rede ao vivo e atalhos para o que está acontecendo. |

Tudo é local: o uso de IA é lido dos arquivos que as próprias CLIs gravam no seu disco. Nada sai do PC.

## Instalar

Requisitos: GNOME Shell 46 (Ubuntu 24.04 LTS), 50 ou 51, `python3` 3.12+ (para o uso de tokens), `glib-compile-schemas`.

```bash
make install        # copia para ~/.local/share/gnome-shell/extensions
make agent          # (opcional) instala a CLI island-agent em ~/.local/bin
```

No **Wayland** o GNOME só descobre extensões novas ao iniciar a sessão: **saia e entre de novo** uma vez, depois:

```bash
make enable         # ou: gnome-extensions enable dynamic-island@island-dynamic-linux
make prefs          # preferências
```

Para remover: `make uninstall`. Logs: `make logs`.

## Como usar

| Gesto | Ação |
|---|---|
| Mouse em cima | Abre (ligado por padrão). Clicar fixa aberta. Avisos com botões não são cobertos. |
| Clique em qualquer parte | Abre na aba do que está aparecendo (aviso, música, timer…); nos ícones de status, abre os Controles. Clique fora ou `Esc` fecha. |
| Botão do meio | Tocar/pausar |
| Botão direito | Notificações e agenda |
| Rolar | Volume (configurável: trocar música ou nada) |
| `←` `→` / `Tab` | Troca de aba |
| `Super+Alt+I` | Abre/fecha a ilha |
| `Super+Alt+A` | Troca de apps |

**Escolha a tela:** em Preferências → Posição → Tela (lista os monitores pelo nome), ou arraste a ilha até o outro monitor. Se a tela escolhida for desconectada, ela volta para a principal.

**Posição livre:** arraste a ilha com o mouse para qualquer lugar da tela. Nos cantos de baixo ela cresce para cima; perto da borda ela nunca sai da tela. Solte-a no topo, no centro, e ela volta para dentro do painel. Nas preferências há atalhos para os 6 cantos.

Nas preferências: posição (dentro do painel, flutuando, colada na borda estilo notch, livre), conteúdo em repouso, expandir no hover, personalidade da mola, cor, abas visíveis e ordem, e cada tipo de atividade.

## IA: Claude Code, Codex e qualquer outra

**Claude Code** funciona sem configurar nada: a extensão lê `~/.claude/sessions/*.json` (status de cada sessão) e `~/.claude/projects/**/*.jsonl` (tokens).

Para **responder permissões e perguntas pela ilha**, adicione os hooks no `~/.claude/settings.json` (junte com os que você já tem):

```json
{
  "hooks": {
    "PermissionRequest": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "island-agent --ask --tool claude --timeout 110", "timeout": 120 }] }],
    "PreToolUse": [{ "matcher": "AskUserQuestion", "hooks": [{ "type": "command", "command": "island-agent --ask --tool claude --timeout 290", "timeout": 300 }] }],
    "PostToolUse":      [{ "hooks": [{ "type": "command", "command": "island-agent --hook --tool claude", "async": true }] }],
    "Notification":     [{ "hooks": [{ "type": "command", "command": "island-agent --hook --tool claude", "async": true }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "island-agent --hook --tool claude", "async": true }] }],
    "Stop":             [{ "hooks": [{ "type": "command", "command": "island-agent --hook --tool claude", "async": true }] }],
    "SessionEnd":       [{ "hooks": [{ "type": "command", "command": "island-agent --hook --tool claude", "async": true }] }]
  }
}
```

Sem a ilha rodando, o `--ask` sai na hora e o Claude pergunta no terminal como sempre. Se ninguém clicar até o `--timeout`, também volta para o terminal.

**Codex**: o uso vem de `~/.codex/sessions/**/*.jsonl`; "trabalhando" é detectado enquanto o arquivo da sessão cresce.

**Limites de 5 h e semanal**: lidos só do disco, sem token e sem rede. Do Claude, a ilha usa os limites que o Claude Code entrega ao seu status line a cada resposta (configure `"statusLine": {"type": "command", "command": "island-agent --statusline"}` em `~/.claude/settings.json`; ele também mostra `Modelo · 5h X% · 7d Y%` no rodapé do Claude), o cache que o Claude Code grava em `~/.claude.json` (atualizado no `/usage`), o que for mais recente, e os avisos de "limite atingido" nas sessões recentes. Do Codex, usa os `rate_limits` que ele registra a cada resposta. Se o dado estiver velho, o cartão avisa e diz como atualizar; uma janela cuja renovação já passou aparece como "renovada".

**Qualquer outra IA** pode reportar o que está fazendo:

```bash
island-agent --tool gemini --state busy --title "refatorando a API"
island-agent --tool gemini --state waiting --message "confirme o deploy"
island-agent --tool gemini --end

island-agent --tool aider --wrap -- aider --model sonnet   # "trabalhando" enquanto o comando roda
```

Os estados ficam em `$XDG_RUNTIME_DIR/island-dynamic-linux/agents/` (somem no reboot).

## Arquitetura

```
extension/
  extension.js        liga serviços + ilha, atalhos, relógio do painel
  lib/spring.js       física de mola (osciladores amortecidos no frame clock)
  lib/panel.js        assume o painel: ícones do canto, bandeja, relógio, Super+V/Super+S
  lib/island.js       a ilha: máquina de estados, morph, modal, filas de toasts/atividades
  lib/widgets.js      equalizador, anel, spinner, sparkle, barras (Cairo, 24–30 fps)
  views/              idle · live (+ bolha) · toast · expanded (abas)
  tabs/               home · media · apps · controls · ai · notifications · timer
  services/           mpris · audio · osd · notifications · power · bluetooth · network
                      timer · recording · system · ai
  helpers/ai_usage.py agrega tokens fora do compositor, incremental (cache por offset)
tools/island-agent    CLI/hook para qualquer IA reportar estado
```

Decisões que importam:

- **Molas em vez de easing**: largura, altura, raio e halo são osciladores amortecidos que mantêm a velocidade quando o alvo muda no meio do caminho (um aviso chegando enquanto a ilha ainda cresce não dá "tranco").
- **Nada pesado na thread do compositor**: o uso de tokens (centenas de MB de JSONL) é calculado num subprocesso Python incremental: ~1 s na primeira vez, ~80 ms depois.
- **Custo zero em repouso**: as animações só rodam enquanto estão visíveis; as estatísticas só são coletadas com a aba aberta.
- **Desliga limpo**: OSD, banners e relógio do painel voltam ao original no `disable()`; testado com ciclos de desligar/ligar.
- **Fallback seguro**: em tela cheia (ilha oculta) o GNOME volta a mostrar os próprios OSDs e banners.

## Desenvolvimento

```bash
make check     # sintaxe JS, schema e Python
make install   # e saia/entre na sessão (Wayland)
make pack      # gera o .zip para extensions.gnome.org
```

Testado num GNOME Shell 50.1 headless isolado (`gnome-shell --headless --virtual-monitor`), com player MPRIS simulado, janelas reais, cliques/teclas virtuais e ciclos de enable/disable.

## Créditos e licença

GPL-3.0-or-later. Estudei e me inspirei nestes projetos (padrões de integração com o GNOME Shell; código reescrito para a API do GNOME 50):

- [andrea-wq/gnome-dynamic-island](https://github.com/andrea-wq/gnome-dynamic-island) (GPL-3.0): interceptação de OSD/notificações, fontes de bateria e gravação
- [RavanaYogan/notch-island](https://github.com/RavanaYogan/notch-island) (MIT): amostragem de CPU/RAM/rede e a ideia do painel de IA
- [EnzoFB06/dynamic-island-gnome](https://github.com/EnzoFB06/dynamic-island-gnome) (GPL-2.0): agentes por hook em diretório de estado
