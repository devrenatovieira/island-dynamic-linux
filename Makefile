UUID      := dynamic-island@island-dynamic-linux
SRC       := extension
DATA_HOME ?= $(or $(XDG_DATA_HOME),$(HOME)/.local/share)
DEST      := $(DATA_HOME)/gnome-shell/extensions/$(UUID)
BIN_DIR   ?= $(HOME)/.local/bin
DIST      := dist
APPS_DIR  := $(DATA_HOME)/applications
DESKTOP   := island-dynamic-linux.desktop
# make install NAME="Fulano" saves the island name without asking
NAME      ?=

.PHONY: all schemas install uninstall enable disable pack check test test-shell clean prefs logs agent

all: schemas

schemas:
	glib-compile-schemas --strict $(SRC)/schemas

check:
	@for f in $$(find $(SRC) -name '*.js'); do \
		cp $$f $${TMPDIR:-/tmp}/dil-check.mjs && node --check $${TMPDIR:-/tmp}/dil-check.mjs || exit 1; \
	done
	glib-compile-schemas --strict --dry-run $(SRC)/schemas
	python3 -I -m py_compile $(SRC)/helpers/ai_usage.py tools/island-agent
	@echo "ok"

test:
	gjs -m tests/unit/run.js

test-shell:
	bash tests/shell/run.sh

install: schemas
	rm -rf $(DEST)
	mkdir -p $(DEST)
	cp -r $(SRC)/* $(DEST)/
	find $(DEST) -name '__pycache__' -prune -exec rm -rf {} +
	chmod +x $(DEST)/helpers/ai_usage.py
	install -Dm644 $(SRC)/data/$(DESKTOP) $(APPS_DIR)/$(DESKTOP)
	@echo "Instalado em $(DEST)"
	@echo "App \"Personalizar Ilha\" adicionado ao menu de aplicativos"
	@echo "Wayland: saia e entre na sessão uma vez; depois: make enable"
	@bash tools/ask-name.sh $(SRC)/schemas "$(NAME)"

agent:
	mkdir -p $(BIN_DIR)
	install -m 755 tools/island-agent $(BIN_DIR)/island-agent
	@echo "island-agent instalado em $(BIN_DIR)"

uninstall:
	-gnome-extensions disable $(UUID)
	rm -rf $(DEST)
	rm -f $(APPS_DIR)/$(DESKTOP)

enable:
	gnome-extensions enable $(UUID)

disable:
	gnome-extensions disable $(UUID)

prefs:
	gnome-extensions prefs $(UUID)

logs:
	journalctl --user -f -o cat /usr/bin/gnome-shell | grep -i --line-buffered ilha

pack: schemas
	mkdir -p $(DIST)
	gnome-extensions pack $(SRC) --force --out-dir=$(DIST) \
		--extra-source=lib --extra-source=services --extra-source=views \
		--extra-source=tabs --extra-source=helpers \
		--extra-source=characters --extra-source=data
	@ls -lh $(DIST)

clean:
	rm -rf $(DIST) $(SRC)/schemas/gschemas.compiled
