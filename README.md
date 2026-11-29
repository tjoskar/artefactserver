# artefactserver

A small, read-only web server for looking at files that AI agents create on a headless machine. Images, STL/3MF (3D view with three.js), HTML mockups, PDF, video/audio and text are shown right in the browser, and every file can be downloaded.

Agents don't need an API, just a directory convention:

```
~/artifacts/<project>/<file>
```

The server reads that directory and lists the newest files first, with a filter per project. The page updates live (Server-Sent Events) when files are added or overwritten. That includes a model you already have open, so you can watch an agent iterate on it.

## Features

- **Images and SVG:** shown on a checkerboard so transparency is visible. Click to toggle full size.
- **STL and 3MF:** rendered with three.js. You can orbit, pan and zoom with mouse or touch. Dimensions are shown in mm, and there is a wireframe toggle and a reset button. Models are Z-up, as in a slicer.
- **HTML mockups:** rendered as real pages in a sandboxed iframe, so scripts, CDN resources such as Tailwind, and relative files in the same directory all work. You can switch between full width, a 390 px mobile width and the source.
- **PDF, video, audio:** shown with the browser's built-in viewers.
- **Text and code:** shown as plain text, for example `.md`, `.json`, `.scad`, `.py` and `.gcode`.
- **Related files:** files with the same name and a different extension, such as `holder.scad`, `holder.stl` and `holder.png`, get buttons to switch between them.
- **Navigation:** previous/next within a project with the arrow keys. Escape goes back to the list.

## Build and run

Only Go (1.24+) is needed. three.js is vendored in `web/vendor/` and embedded in the binary, so there's no npm and no build step for the frontend.

```sh
make run       # build and run on 127.0.0.1:8088 against ~/artifacts
make install   # install ~/.local/bin/artefactserver and a systemd user service
```

Configuration (flags or environment variables):

| Flag | Environment variable | Default |
|---|---|---|
| `-addr` | `ARTIFACTS_ADDR` | `127.0.0.1:8088` |
| `-dir` | `ARTIFACTS_DIR` | `~/artifacts` |

The unit file in `deploy/` listens on `:8088`, which covers both LAN and Tailscale. It caps memory at 64 MB; in practice the server uses about 3–10 MB.

## Routes

| Route | What |
|---|---|
| `/` | List. `?p=<project>` filters by project |
| `/view/<project>/<file>` | Viewer |
| `/files/<project>/<file>` | Raw file. `?download` forces a download |
| `/api/files` | JSON list |
| `/events` | Server-Sent Events (`change`) |
| `/healthz` | `ok` |

## Security

- **Read-only.** The server has no routes that write anything.
- **No escaping the directory.** `os.Root` blocks paths that leave the directory, both through `..` and through symlinks.
- **Hidden files** are neither listed nor served.
- **HTML** is served with `Content-Security-Policy: sandbox allow-scripts …` and without `allow-same-origin`. A page runs in an opaque origin, so it can't read the viewer's API or the page around it. `Access-Control-Allow-Origin` is sent only for `Origin: null`, which lets a sandboxed page load its own ES modules.
- **SVG and XML** are served with a strict sandbox CSP that blocks scripts.
- **No authentication.** The server is meant to sit behind a trusted network, such as Tailscale or a home LAN.

## Telling agents about it

Put something like this in the agent's instructions (for example `CLAUDE.md` or `AGENTS.md`):

```md
- Save files the user should look at in `~/artifacts/<project>/`, where `<project>` is the
  name of the working directory. Copy them there; the same name overwrites.
- Always print a link: `http://<host>:8088/view/<project>/<file>`, URL-encoded.
- For 3D models, save the `.scad` and export a `.stl`/`.3mf` with the same name next to it.
```

## Upgrading three.js

```sh
make three V=0.188.0
```
