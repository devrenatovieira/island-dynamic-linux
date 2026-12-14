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
# make install BATTERY=yes|no answers the battery-protection question
BATTERY   ?=
# translations: msgids are Portuguese, po/ holds the other languages
DOMAIN    := island-dynamic-linux
PO_DIR    := po
LINGUAS   := $(shell cat $(PO_DIR)/LINGUAS 2>/dev/null)

.PHONY: all schemas install uninstall enable disable pack check test test-shell clean prefs logs agent po

all: schemas

schemas:
	glib-compile-schemas --strict $(SRC)/schemas

check:
	@for f in $$(find $(SRC) -name '*.js'); do \
		cp $$f $${TMPDIR:-/tmp}/dil-check.mjs && node --check $${TMPDIR:-/tmp}/dil-check.mjs || exit 1; \
	done
	glib-compile-schemas --strict --dry-run $(SRC)/schemas
	python3 -I -m py_compile $(SRC)/helpers/ai_usage.py tools/island-agent
	@for f in $$(find $(SRC) -name '*.mjs'); do node --check $$f || exit 1; done
	@# translations: required in CI; locally only a warning when gettext is missing
	@if ! command -v msgfmt >/dev/null; then \
		if [ -n "$$CI" ]; then echo "msgfmt não encontrado: instale o pacote gettext"; exit 1; fi; \
		echo "Aviso: msgfmt não encontrado (pacote gettext); traduções não verificadas"; \
	else \
		for l in $(LINGUAS); do \
			msgfmt --check -o /dev/null $(PO_DIR)/$$l.po || exit 1; \
			out=$$(LC_ALL=C msgfmt --statistics -o /dev/null $(PO_DIR)/$$l.po 2>&1); \
			case "$$out" in *untranslated*|*fuzzy*) echo "$(PO_DIR)/$$l.po incompleto: $$out"; exit 1;; esac; \
		done; \
	fi
	@echo "ok"

# regenerate the template from the sources and merge it into every language
po:
	find $(SRC) -name '*.js' | sort | xgettext --from-code=UTF-8 --language=JavaScript -k_ -kngettext:1,2 \
		--package-name=$(DOMAIN) -o $(PO_DIR)/$(DOMAIN).pot -f -
	@for l in $(LINGUAS); do \
		msgmerge --quiet --update --backup=none $(PO_DIR)/$$l.po $(PO_DIR)/$(DOMAIN).pot || exit 1; \
	done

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
	@if command -v msgfmt >/dev/null; then \
		for l in $(LINGUAS); do \
			mkdir -p $(DEST)/locale/$$l/LC_MESSAGES; \
			msgfmt -o $(DEST)/locale/$$l/LC_MESSAGES/$(DOMAIN).mo $(PO_DIR)/$$l.po || exit 1; \
		done; \
	else \
		echo "Aviso: msgfmt não encontrado (pacote gettext); a ilha fica só em português"; \
	fi
	install -Dm644 $(SRC)/data/$(DESKTOP) $(APPS_DIR)/$(DESKTOP)
	@echo "Instalado em $(DEST)"
	@echo "App \"Personalizar Ilha\" adicionado ao menu de aplicativos"
	@echo "Wayland: saia e entre na sessão uma vez; depois: make enable"
	@bash tools/ask-battery.sh $(SRC)/schemas $(DEST)/helpers/battery "$(BATTERY)"
	@bash tools/ask-name.sh $(SRC)/schemas "$(NAME)"

agent:
	mkdir -p $(BIN_DIR)
	install -m 755 tools/island-agent $(BIN_DIR)/island-agent
	@echo "island-agent instalado em $(BIN_DIR)"

uninstall:
	-gnome-extensions disable $(UUID)
	@if [ -x /usr/local/libexec/island-dynamic-linux/battery-helper ]; then \
		pkexec /usr/local/libexec/island-dynamic-linux/battery-helper restore \
			"$$(gsettings --schemadir $(DEST)/schemas get org.gnome.shell.extensions.island-dynamic-linux battery-prev-type 2>/dev/null | tr -d "'" | grep . || echo Standard)" || true; \
		pkexec /bin/bash $(SRC)/helpers/battery/setup.sh uninstall || true; \
	fi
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
		--extra-source=characters --extra-source=data --extra-source=wrapped \
		--extra-source=wrappedPage.js --podir=../$(PO_DIR)
	@ls -lh $(DIST)

clean:
	rm -rf $(DIST) $(SRC)/schemas/gschemas.compiled
