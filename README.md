# artefactserver

En liten, skrivskyddad webbserver som visar filer som AI-agenter sparar på en server utan skärm. Bilder, STL/3MF (3D-vy med three.js), PDF, video/ljud och text visas direkt i webbläsaren. Alla filer går att ladda ner.

Agenterna behöver inget API, bara en katalogkonvention:

```
~/artifacts/<projekt>/<fil>
```

Servern läser katalogen och visar de senaste filerna först, filtrerbart per projekt. Sidan uppdateras live (SSE) när filer läggs till eller skrivs över. Det gäller även en modell som du redan har öppen.

## Bygga och köra

Kräver bara Go (1.24+). three.js ligger färdignedladdat i `web/vendor/` och bäddas in i binären, så npm behövs inte.

```sh
make run       # bygger och kör på 127.0.0.1:8088 mot ~/artifacts
make install   # installerar ~/.local/bin/artefactserver och en systemd user-tjänst
```

Konfiguration (flaggor eller miljövariabler):

| Flagga | Miljövariabel | Standard |
|---|---|---|
| `-addr` | `ARTIFACTS_ADDR` | `127.0.0.1:8088` |
| `-dir` | `ARTIFACTS_DIR` | `~/artifacts` |

Unit-filen i `deploy/` lyssnar på `:8088` (LAN och Tailscale) och begränsar minnet till 64 MB. I drift använder den ungefär 3–10 MB.

## Vägar

| Väg | Vad |
|---|---|
| `/` | Lista, `?p=<projekt>` filtrerar |
| `/view/<projekt>/<fil>` | Visare |
| `/files/<projekt>/<fil>` | Rå fil, `?download` ger nedladdning |
| `/api/files` | JSON-lista |
| `/events` | Server-Sent Events (`change`) |
| `/healthz` | `ok` |

## Säkerhet

- Bara läsning. Inga skrivvägar.
- `os.Root` hindrar att en sökväg tar sig ut ur katalogen, varken med `..` eller med symlänkar.
- Dolda filer visas inte och serveras inte.
- HTML, SVG och XML serveras med `Content-Security-Policy: sandbox`, så att filer som agenter skrivit inte kan köra skript på samma origin.
- Ingen inloggning. Servern är tänkt att ligga bakom ett betrott nät, t.ex. Tailscale eller LAN.

## Uppgradera three.js

```sh
make three V=0.188.0
```
