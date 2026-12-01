package web

import (
	"fmt"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"github.com/kyleraykbs/MusOak-Web/internal/config"
)

// handleAPI routes the app's API calls to the backend the user chose.
//
// Every request carries what it needs: which backend (header, then cookie,
// then the configured default) and who the caller is (their bearer token, or
// the session cookie when the request comes from a media element that cannot
// set headers). This server keeps neither.
func (s *Server) handleAPI(w http.ResponseWriter, r *http.Request) {
	target, err := s.route(s.selected(r))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	// There is one proxy for the life of this server - it holds nothing that
	// belongs to a request - so where this one goes is written on the request
	// itself before it is handed over.
	r.URL.Scheme = target.Scheme
	r.URL.Host = target.Host
	// The backend is addressed by its own name: the Host line it reads is that
	// one, not the name this server answers to.
	r.Host = ""
	s.proxy.ServeHTTP(w, r)
}

// gateHeader is where a request carries a private server's own password.
const gateHeader = "X-MusOak-Password"

// newProxy is the reverse proxy every API request goes through, built once with
// the transport. The whole of the routing is in the rewrite: which backend a
// request goes to has been decided - header, then query, then cookie, then the
// configured default - before it arrives here.
func (s *Server) newProxy() *httputil.ReverseProxy {
	return &httputil.ReverseProxy{
		Transport: s.transport, // the one that refuses private ranges when asked
		Rewrite: func(out *httputil.ProxyRequest) {
			// The path, the query and the headers are the caller's own, on
			// their way to the backend the request was pointed at. The routing
			// parameter is ours, not the backend's.
			query := out.In.URL.Query()
			query.Del(routeParam)
			out.Out.URL.RawQuery = query.Encode()
			out.Out.Header.Set("User-Agent", "musoak-web/1")

			// A request from a media element carries no Authorization header;
			// the session cookie is its stand-in. The backend never sees the
			// cookie itself.
			//
			// Only for the backend that session is with. The backend can be
			// named by anyone who can make this browser fetch a URL (`?ms=`),
			// and a token sent wherever a link points is a token given away.
			if out.Out.Header.Get("Authorization") == "" && s.sessionIsWith(out.In) {
				if cookie, err := out.In.Cookie(tokenCookie); err == nil && cookie.Value != "" {
					out.Out.Header.Set("Authorization", "Bearer "+cookie.Value)
				}
			}
			// A private server's password, the same way and for the same
			// reason: kept for the one backend it was given to.
			if out.Out.Header.Get(gateHeader) == "" && s.sessionIsWith(out.In) {
				if cookie, err := out.In.Cookie(gateCookie); err == nil && cookie.Value != "" {
					if value, err := url.QueryUnescape(cookie.Value); err == nil {
						out.Out.Header.Set(gateHeader, value)
					}
				}
			}
			out.Out.Header.Del("Cookie")
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			s.logger.Debug("proxy: backend unreachable", "error", err)
			writeError(w, http.StatusBadGateway, "that server did not answer")
		},
	}
}

// selected is the backend this request goes through: what the request says,
// then what the browser session says, then where this deployment points people.
// A query parameter is the fallback for elements that can set neither headers
// nor anything else — audio and images name their backend in the URL.
func (s *Server) selected(r *http.Request) string {
	if header := strings.TrimSpace(r.Header.Get(serverHeader)); header != "" {
		return header
	}
	if query := strings.TrimSpace(r.URL.Query().Get(routeParam)); query != "" {
		return query
	}
	if cookie, err := r.Cookie(serverCookie); err == nil && strings.TrimSpace(cookie.Value) != "" {
		return strings.TrimSpace(cookie.Value)
	}
	return s.cfg.DefaultServer
}

// sessionIsWith reports whether the backend this request is going to is the one
// the browser's session cookies were issued for.
func (s *Server) sessionIsWith(r *http.Request) bool {
	cookie, err := r.Cookie(serverCookie)
	if err != nil {
		return false
	}
	same := func(raw string) string { return strings.TrimRight(strings.TrimSpace(raw), "/") }
	session := same(cookie.Value)
	return session != "" && session == same(s.selected(r))
}

// route turns what a user chose into a backend this deployment will talk to.
func (s *Server) route(raw string) (*url.URL, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, fmt.Errorf("no server chosen: pick one in the server menu")
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return nil, fmt.Errorf("%q is not an http or https URL", raw)
	}
	if parsed.User != nil {
		return nil, fmt.Errorf("a server URL may not carry credentials")
	}
	if !s.allowed(raw) {
		return nil, fmt.Errorf("this web UI routes to its listed servers only")
	}
	if s.cfg.BlockPrivateServers && isPrivateHost(parsed.Hostname()) {
		return nil, fmt.Errorf("this web UI does not route to private addresses")
	}
	parsed.Path = ""
	parsed.RawPath = ""
	return parsed, nil
}

func (s *Server) allowed(raw string) bool {
	if listed(s.cfg.Servers, raw) {
		return true
	}
	return s.cfg.AllowCustom() || listed([]config.Server{{URL: s.cfg.DefaultServer}}, raw)
}

func isPrivateHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	// Names are policed where the connection is made (dialGuard), which is the
	// only place their real address is known.
	if ip := net.ParseIP(host); ip != nil {
		return isPrivate(ip)
	}
	return false
}
