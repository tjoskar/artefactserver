// artefactserver shows files that AI agents save in a directory (default ~/artifacts)
// in the browser. Read-only: the server only ever reads the directory.
package main

import (
	"crypto/sha1"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

//go:embed web
var webFS embed.FS

type entry struct {
	Project string    `json:"project"`
	Path    string    `json:"path"` // relative to the root, project first
	Name    string    `json:"name"`
	Size    int64     `json:"size"`
	ModTime time.Time `json:"mtime"`
	Kind    string    `json:"kind"`
}

var kinds = map[string]string{}

func init() {
	for kind, exts := range map[string][]string{
		"image": {"png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg"},
		"model": {"stl", "3mf"},
		"pdf":   {"pdf"},
		"html":  {"html", "htm"},
		"video": {"mp4", "webm", "mov"},
		"audio": {"mp3", "wav", "ogg", "flac", "m4a"},
		"text": {"txt", "md", "markdown", "json", "yaml", "yml", "toml", "csv", "tsv", "log",
			"go", "js", "mjs", "ts", "tsx", "jsx", "py", "sh", "bash", "zsh", "rs", "c", "h", "cpp",
			"hpp", "java", "kt", "rb", "lua", "sql", "css", "xml", "ini", "conf",
			"scad", "gcode", "diff", "patch", "env.example"},
	} {
		for _, e := range exts {
			kinds[e] = kind
		}
	}
}

func kindOf(name string) string {
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(name), "."))
	if k, ok := kinds[ext]; ok {
		return k
	}
	return "other"
}

type server struct {
	root *os.Root
	dir  string
}

// list walks the whole directory, skipping hidden files and directories.
// Files directly in the root go into project "_" (except README.md, which is for agents).
func (s *server) list() ([]entry, error) {
	var out []entry
	err := fs.WalkDir(s.root.FS(), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if p == "." {
				return err
			}
			return nil // unreadable entry: skip
		}
		if p != "." && strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() || !d.Type().IsRegular() || p == "README.md" {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		project := "_"
		if i := strings.IndexByte(p, '/'); i >= 0 {
			project = p[:i]
		}
		out = append(out, entry{
			Project: project, Path: p, Name: path.Base(p),
			Size: info.Size(), ModTime: info.ModTime(), Kind: kindOf(p),
		})
		return nil
	})
	sort.Slice(out, func(i, j int) bool { return out[i].ModTime.After(out[j].ModTime) })
	return out, err
}

func (s *server) handleList(w http.ResponseWriter, r *http.Request) {
	files, err := s.list()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if files == nil {
		files = []entry{}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(files)
}

// handleFile serves one file. os.Root keeps the path from escaping the directory.
func (s *server) handleFile(w http.ResponseWriter, r *http.Request) {
	p := r.PathValue("path")
	if p == "" || strings.Contains("/"+p+"/", "/.") {
		http.NotFound(w, r)
		return
	}
	f, err := s.root.Open(p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	ct := mime.TypeByExtension(strings.ToLower(filepath.Ext(p)))
	if ct == "" && kindOf(p) == "text" {
		ct = "text/plain; charset=utf-8"
	}
	if ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	// The files are written by agents and must never run code on the viewer's origin.
	// (Not applied to PDF: Chrome's PDF viewer refuses to render in a sandbox.)
	switch {
	case strings.Contains(ct, "html"):
		// Mockups may run scripts and load CDN resources, but in their own opaque origin
		// (no allow-same-origin), so they cannot read anything from the viewer.
		w.Header().Set("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-popups allow-modals")
	case strings.Contains(ct, "svg") || strings.Contains(ct, "xml"):
		w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'")
	}
	// A sandboxed HTML page has origin "null" and needs CORS to load e.g. its own
	// ES modules from the same directory. Only for "null", never "*".
	if r.Header.Get("Origin") == "null" {
		w.Header().Set("Access-Control-Allow-Origin", "null")
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-cache")
	if r.URL.Query().Has("download") {
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(p)}))
	}
	http.ServeContent(w, r, path.Base(p), info.ModTime(), f)
}

// fingerprint changes when any file is added, removed or rewritten.
func (s *server) fingerprint() string {
	files, _ := s.list()
	h := sha1.New()
	for _, f := range files {
		fmt.Fprintf(h, "%s\x00%d\x00%d\n", f.Path, f.Size, f.ModTime.UnixNano())
	}
	return hex.EncodeToString(h.Sum(nil))
}

// watcher polls the directory only while some browser is listening on /events.
type watcher struct {
	s       *server
	mu      sync.Mutex
	clients map[chan struct{}]struct{}
	running bool
}

func (wt *watcher) subscribe() chan struct{} {
	ch := make(chan struct{}, 1)
	wt.mu.Lock()
	wt.clients[ch] = struct{}{}
	if !wt.running {
		wt.running = true
		go wt.loop()
	}
	wt.mu.Unlock()
	return ch
}

func (wt *watcher) unsubscribe(ch chan struct{}) {
	wt.mu.Lock()
	delete(wt.clients, ch)
	wt.mu.Unlock()
}

func (wt *watcher) loop() {
	last := wt.s.fingerprint()
	t := time.NewTicker(2 * time.Second)
	defer t.Stop()
	for range t.C {
		wt.mu.Lock()
		if len(wt.clients) == 0 {
			wt.running = false
			wt.mu.Unlock()
			return
		}
		wt.mu.Unlock()
		fp := wt.s.fingerprint()
		if fp == last {
			continue
		}
		last = fp
		wt.mu.Lock()
		for ch := range wt.clients {
			select {
			case ch <- struct{}{}:
			default:
			}
		}
		wt.mu.Unlock()
	}
}

func (wt *watcher) handleEvents(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming not supported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	ch := wt.subscribe()
	defer wt.unsubscribe(ch)
	fmt.Fprint(w, "retry: 3000\n: ok\n\n")
	fl.Flush()
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ch:
			fmt.Fprint(w, "event: change\ndata: {}\n\n")
		case <-ping.C:
			fmt.Fprint(w, ": ping\n\n")
		}
		fl.Flush()
	}
}

func main() {
	home, _ := os.UserHomeDir()
	addr := flag.String("addr", envOr("ARTIFACTS_ADDR", "127.0.0.1:8088"), "address to listen on")
	dir := flag.String("dir", envOr("ARTIFACTS_DIR", filepath.Join(home, "artifacts")), "directory to serve")
	flag.Parse()

	if err := os.MkdirAll(*dir, 0o755); err != nil {
		log.Fatal(err)
	}
	root, err := os.OpenRoot(*dir)
	if err != nil {
		log.Fatal(err)
	}
	s := &server{root: root, dir: *dir}
	wt := &watcher{s: s, clients: map[chan struct{}]struct{}{}}

	web, _ := fs.Sub(webFS, "web")
	index, err := fs.ReadFile(web, "index.html")
	if err != nil {
		log.Fatal(err)
	}
	serveIndex := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.Write(index)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", serveIndex)
	mux.HandleFunc("GET /view/{path...}", serveIndex)
	mux.HandleFunc("GET /api/files", s.handleList)
	mux.HandleFunc("GET /events", wt.handleEvents)
	mux.HandleFunc("GET /files/{path...}", s.handleFile)
	mux.Handle("GET /static/", http.StripPrefix("/static/", http.FileServerFS(web)))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok\n")) })

	srv := &http.Server{Addr: *addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	log.Printf("artefactserver: serving %s on http://%s", *dir, *addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}
