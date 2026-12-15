// Command ewproto serves the EW tower defense prototype locally.
// Run: go run .   then open http://<host>:8080
//
// The game itself is only the static files in public/. They need no
// server code, so the same folder can also be hosted as a static site.
package main

import (
	"embed"
	"flag"
	"io/fs"
	"log"
	"net/http"
)

//go:embed public
var staticFiles embed.FS

func main() {
	addr := flag.String("addr", ":8080", "address to listen on, e.g. :8080 or 0.0.0.0:80")
	flag.Parse()

	root, err := fs.Sub(staticFiles, "public")
	if err != nil {
		log.Fatal(err)
	}
	files := http.FileServer(http.FS(root))
	http.Handle("/", noCache(files))

	log.Printf("EW prototype: http://localhost%s", *addr)
	log.Fatal(http.ListenAndServe(*addr, nil))
}

// noCache stops browsers from keeping old game files between builds.
func noCache(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		h.ServeHTTP(w, r)
	})
}
