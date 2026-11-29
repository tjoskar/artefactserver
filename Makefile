BIN := $(HOME)/.local/bin/artefactserver
UNIT := $(HOME)/.config/systemd/user/artefactserver.service

.PHONY: build install run three

build:
	go build -trimpath -ldflags="-s -w" -o artefactserver .

# Build, install the binary and the user unit, and restart the service.
install: build
	install -Dm755 artefactserver $(BIN)
	install -Dm644 deploy/artefactserver.service $(UNIT)
	systemctl --user daemon-reload
	systemctl --user enable artefactserver
	systemctl --user restart artefactserver

run: build
	./artefactserver -addr 127.0.0.1:8088

# Upgrade three.js: make three V=0.188.0
three:
	scripts/vendor-three.sh $(V)
