package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	defaultPort               = "8100"
	defaultFetchTimeoutMs     = 30000
	maxRedirects              = 3
	defaultUserAgent          = "AptvPlayer/1.4.10"
	maxSignedExpiresWindowSec = 4*60*60 + 60
	maxFetchBytes             = 16 * 1024 * 1024 // /fetch 响应上限 16MiB，防止异常流耗尽带宽与内存
)

// 仅放行常见媒体与二进制分片 MIME，防止上游返回 text/html 或 image/svg+xml 触发代理同源 XSS
func sanitizeSegmentContentType(raw string) string {
	mediaType := strings.ToLower(strings.TrimSpace(strings.Split(raw, ";")[0]))
	if mediaType == "" {
		return "video/mp2t"
	}
	if strings.HasPrefix(mediaType, "video/") || strings.HasPrefix(mediaType, "audio/") {
		return mediaType
	}
	switch mediaType {
	case "application/octet-stream",
		"application/vnd.apple.mpegurl",
		"application/x-mpegurl",
		"application/mp4",
		"image/jpeg",
		"image/png",
		"image/webp":
		return mediaType
	default:
		return "application/octet-stream"
	}
}

type config struct {
	Port         string
	ProxyToken   string
	FetchToken   string
	FetchTimeout time.Duration
	AllowPrivate bool // 仅用于本机单元测试环回桩
}

type httpError struct {
	status  int
	message string
}

func (e *httpError) Error() string {
	return e.message
}

var copyBufPool = sync.Pool{
	New: func() any {
		buf := make([]byte, 32*1024)
		return &buf
	},
}

func loadConfig() config {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = defaultPort
	}
	proxyToken := os.Getenv("PROXY_TOKEN")
	fetchToken := os.Getenv("FETCH_TOKEN")
	if fetchToken == "" {
		fetchToken = proxyToken
	}
	timeoutMs := defaultFetchTimeoutMs
	if raw := strings.TrimSpace(os.Getenv("FETCH_TIMEOUT")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			timeoutMs = parsed
		}
	}
	return config{
		Port:         port,
		ProxyToken:   proxyToken,
		FetchToken:   fetchToken,
		FetchTimeout: time.Duration(timeoutMs) * time.Millisecond,
	}
}

func safeTokenEquals(a, b string) bool {
	if a == "" || b == "" || len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// marshalJSONNoEscape 与 JS JSON.stringify 逐字节一致（不转义 & / < / >），
// 确保含查询参数的 URL 计算出的 HMAC 签名与主站 Node.js 一致。
func marshalJSONNoEscape(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buf.Bytes(), []byte("\n")), nil
}

func computeSegmentSignature(secret, target, ua, expires string) (string, error) {
	payload, err := marshalJSONNoEscape([]string{target, ua, expires})
	if err != nil {
		return "", err
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(payload)
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

func isPrivateIP(addr netip.Addr) bool {
	if !addr.IsValid() {
		return true
	}
	addr = addr.Unmap()
	if addr.Is4() {
		b := addr.As4()
		a, second, third := b[0], b[1], b[2]
		if a == 0 || a == 10 || a == 127 {
			return true
		}
		if a == 169 && second == 254 {
			return true
		}
		if a == 172 && second >= 16 && second <= 31 {
			return true
		}
		if a == 192 && second == 168 {
			return true
		}
		if a == 100 && second >= 64 && second <= 127 {
			return true
		}
		// RFC 6890 / 5737 / 2544 保留/文档/基准测试网段
		if a == 192 && second == 0 && (third == 0 || third == 2) {
			return true
		}
		if a == 198 && (second == 18 || second == 19) {
			return true
		}
		if a == 198 && second == 51 && third == 100 {
			return true
		}
		if a == 203 && second == 0 && third == 113 {
			return true
		}
		if a >= 224 {
			return true
		}
		return false
	}
	if addr.Is6() {
		if addr.IsUnspecified() || addr.IsLoopback() || addr.IsMulticast() {
			return true
		}
		b := addr.As16()
		// fc00::/7 unique local
		if b[0]&0xfe == 0xfc {
			return true
		}
		// fe80::/10 link-local
		if b[0] == 0xfe && b[1]&0xc0 == 0x80 {
			return true
		}
		// ::/96 已弃用 IPv4 兼容地址
		if b[0] == 0 && b[1] == 0 && b[2] == 0 && b[3] == 0 &&
			b[4] == 0 && b[5] == 0 && b[6] == 0 && b[7] == 0 &&
			b[8] == 0 && b[9] == 0 && b[10] == 0 && b[11] == 0 {
			return true
		}
		// 64:ff9b::/96 NAT64 知名转换前缀（低 32 位为内嵌 IPv4）
		if b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b &&
			b[4] == 0 && b[5] == 0 && b[6] == 0 && b[7] == 0 &&
			b[8] == 0 && b[9] == 0 && b[10] == 0 && b[11] == 0 {
			embedded := netip.AddrFrom4([4]byte{b[12], b[13], b[14], b[15]})
			return isPrivateIP(embedded)
		}
		// 64:ff9b:1::/48 NAT64 本地使用前缀
		if b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b &&
			b[4] == 0x00 && b[5] == 0x01 {
			return true
		}
		// 2002::/16 6to4（第 3-6 字节为内嵌 IPv4）
		if b[0] == 0x20 && b[1] == 0x02 {
			embedded := netip.AddrFrom4([4]byte{b[2], b[3], b[4], b[5]})
			return isPrivateIP(embedded)
		}
		// 2001::/32 Teredo & 2001:db8::/32 文档保留地址
		if b[0] == 0x20 && b[1] == 0x01 &&
			((b[2] == 0x00 && b[3] == 0x00) || (b[2] == 0x0d && b[3] == 0xb8)) {
			return true
		}
		return false
	}
	return true
}

func normalizeHost(hostname string) string {
	h := strings.TrimPrefix(hostname, "[")
	h = strings.TrimSuffix(h, "]")
	if idx := strings.IndexByte(h, '%'); idx >= 0 {
		h = h[:idx]
	}
	h = strings.ToLower(strings.TrimSpace(h))
	return strings.TrimRight(h, ".")
}

func isForbiddenHost(hostname string) bool {
	h := normalizeHost(hostname)
	if h == "" ||
		h == "localhost" ||
		h == "metadata" ||
		h == "metadata.google.internal" ||
		strings.HasSuffix(h, ".localhost") ||
		strings.HasSuffix(h, ".local") ||
		strings.HasSuffix(h, ".internal") {
		return true
	}
	if addr, err := netip.ParseAddr(h); err == nil {
		return isPrivateIP(addr)
	}
	return false
}

func validateTargetURL(raw string, allowPrivate bool) (*url.URL, error) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Host == "" {
		return nil, &httpError{status: http.StatusBadRequest, message: "Malformed url"}
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, &httpError{status: http.StatusBadRequest, message: "Only http/https supported"}
	}
	if parsed.User != nil {
		return nil, &httpError{status: http.StatusBadRequest, message: "Credentials in URL not allowed"}
	}
	if !allowPrivate && isForbiddenHost(parsed.Hostname()) {
		return nil, &httpError{status: http.StatusForbidden, message: "Forbidden target host"}
	}
	return parsed, nil
}

type proxyServer struct {
	cfg    config
	client *http.Client
	now    func() time.Time
}

func newProxyServer(cfg config) *proxyServer {
	dialer := &net.Dialer{
		Timeout:   cfg.FetchTimeout,
		KeepAlive: 30 * time.Second,
	}

	transport := &http.Transport{
		Proxy:                 nil,
		MaxIdleConns:          128,
		MaxIdleConnsPerHost:   32,
		IdleConnTimeout:       60 * time.Second,
		TLSHandshakeTimeout:   minDuration(cfg.FetchTimeout, 15*time.Second),
		ResponseHeaderTimeout: cfg.FetchTimeout,
		ExpectContinueTimeout: 1 * time.Second,
		DisableCompression:    true,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil {
				return nil, err
			}
			if cfg.AllowPrivate {
				return dialer.DialContext(ctx, network, address)
			}
			if isForbiddenHost(host) {
				return nil, &httpError{status: http.StatusForbidden, message: "Forbidden target host"}
			}
			cleanHost := normalizeHost(host)
			if addr, parseErr := netip.ParseAddr(cleanHost); parseErr == nil {
				if isPrivateIP(addr) {
					return nil, &httpError{status: http.StatusForbidden, message: "Forbidden target host"}
				}
				return dialer.DialContext(ctx, network, net.JoinHostPort(addr.String(), port))
			}

			ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", cleanHost)
			if err != nil {
				return nil, err
			}
			if len(ips) == 0 {
				return nil, &httpError{status: http.StatusServiceUnavailable, message: "Network connection failed"}
			}
			for _, ip := range ips {
				if isPrivateIP(ip) {
					return nil, &httpError{status: http.StatusForbidden, message: "Target host resolves to forbidden IP"}
				}
			}
			var lastErr error
			for _, ip := range ips {
				conn, dialErr := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
				if dialErr == nil {
					return conn, nil
				}
				lastErr = dialErr
			}
			return nil, lastErr
		},
	}

	client := &http.Client{
		Transport: transport,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	return &proxyServer{
		cfg:    cfg,
		client: client,
		now:    time.Now,
	}
}

func minDuration(a, b time.Duration) time.Duration {
	if a < b {
		return a
	}
	return b
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (s *proxyServer) parseRequest(req *http.Request, isFetch bool) (*url.URL, string, *httpError) {
	query := req.URL.Query()
	rawTarget := query.Get("url")
	if rawTarget == "" {
		return nil, "", &httpError{status: http.StatusBadRequest, message: "Missing url"}
	}

	expectedToken := s.cfg.ProxyToken
	if isFetch {
		expectedToken = s.cfg.FetchToken
	}

	if expectedToken != "" {
		signed := false
		if !isFetch {
			expires := query.Get("expires")
			sig := query.Get("sig")
			if expires != "" && sig != "" {
				nowSec := s.now().Unix()
				if expSec, err := strconv.ParseInt(expires, 10, 64); err == nil &&
					expSec > nowSec &&
					expSec <= nowSec+maxSignedExpiresWindowSec {
					if expectedSig, err := computeSegmentSignature(
						expectedToken,
						rawTarget,
						query.Get("ua"),
						expires,
					); err == nil && safeTokenEquals(sig, expectedSig) {
						signed = true
					}
				}
			}
		}
		if !signed && !safeTokenEquals(query.Get("token"), expectedToken) {
			return nil, "", &httpError{status: http.StatusForbidden, message: "Invalid token"}
		}
	}

	parsed, err := validateTargetURL(rawTarget, s.cfg.AllowPrivate)
	if err != nil {
		var he *httpError
		if errors.As(err, &he) {
			return nil, "", he
		}
		return nil, "", &httpError{status: http.StatusBadRequest, message: "Malformed url"}
	}

	ua := query.Get("ua")
	if ua == "" {
		ua = defaultUserAgent
	}
	return parsed, ua, nil
}

func (s *proxyServer) fetchWithSafeRedirects(
	ctx context.Context,
	method string,
	initialURL *url.URL,
	ua string,
	isFetch bool,
	rangeHeader string,
) (*http.Response, string, error) {
	currentURL := initialURL
	for hop := 0; hop <= maxRedirects; hop++ {
		upReq, err := http.NewRequestWithContext(ctx, method, currentURL.String(), nil)
		if err != nil {
			return nil, "", &httpError{status: http.StatusBadRequest, message: "Malformed url"}
		}
		upReq.Header.Set("User-Agent", ua)
		if isFetch {
			upReq.Header.Set("Accept", "application/vnd.apple.mpegurl, application/x-mpegurl, application/octet-stream, */*")
		} else {
			upReq.Header.Set("Accept", "video/mp2t, video/*, */*")
		}
		upReq.Header.Set("Accept-Encoding", "identity")
		upReq.Header.Set("Cache-Control", "no-cache")
		if rangeHeader != "" {
			upReq.Header.Set("Range", rangeHeader)
		}

		resp, err := s.client.Do(upReq)
		if err != nil {
			return nil, "", err
		}

		location := resp.Header.Get("Location")
		if resp.StatusCode >= 300 && resp.StatusCode < 400 && location != "" {
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()
			if hop == maxRedirects {
				return nil, "", &httpError{status: http.StatusBadGateway, message: "Too many redirects"}
			}
			ref, parseErr := url.Parse(location)
			if parseErr != nil {
				return nil, "", &httpError{status: http.StatusBadGateway, message: "Invalid redirect location"}
			}
			nextRaw := currentURL.ResolveReference(ref).String()
			nextURL, valErr := validateTargetURL(nextRaw, s.cfg.AllowPrivate)
			if valErr != nil {
				return nil, "", valErr
			}
			currentURL = nextURL
			continue
		}

		return resp, currentURL.String(), nil
	}

	return nil, "", &httpError{status: http.StatusBadGateway, message: "Too many redirects"}
}

func (s *proxyServer) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")

	if req.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS, HEAD")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Range, Origin, Accept, User-Agent")
		w.WriteHeader(http.StatusNoContent)
		return
	}

	if req.Method != http.MethodGet && req.Method != http.MethodHead {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
		return
	}

	if req.URL.Path == "/health" {
		ok := s.cfg.ProxyToken != "" &&
			safeTokenEquals(req.Header.Get("Authorization"), "Bearer "+s.cfg.ProxyToken)
		w.Header().Set("Cache-Control", "no-store")
		status := http.StatusForbidden
		if ok {
			status = http.StatusOK
		}
		writeJSON(w, status, map[string]bool{"ok": ok})
		return
	}

	isFetch := strings.HasPrefix(req.URL.Path, "/fetch")
	target, ua, reqErr := s.parseRequest(req, isFetch)
	if reqErr != nil {
		writeJSON(w, reqErr.status, map[string]string{"error": reqErr.message})
		return
	}

	resp, finalURL, err := s.fetchWithSafeRedirects(
		req.Context(),
		req.Method,
		target,
		ua,
		isFetch,
		req.Header.Get("Range"),
	)
	if err != nil {
		if req.Context().Err() != nil {
			return
		}
		var he *httpError
		if errors.As(err, &he) {
			writeJSON(w, he.status, map[string]string{"error": he.message})
			return
		}
		var netErr net.Error
		if errors.As(err, &netErr) && netErr.Timeout() {
			writeJSON(w, http.StatusRequestTimeout, map[string]string{"error": "Upstream request timeout"})
			return
		}
		var dnsErr *net.DNSError
		var opErr *net.OpError
		if errors.As(err, &dnsErr) || errors.As(err, &opErr) {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Network connection failed"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Failed to fetch upstream"})
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || (resp.StatusCode >= 300 && resp.StatusCode != http.StatusPartialContent) {
		status := resp.StatusCode
		if status >= 500 {
			status = http.StatusBadGateway
		}
		writeJSON(w, status, map[string]string{
			"error": fmt.Sprintf("Upstream error: %d %s", resp.StatusCode, http.StatusText(resp.StatusCode)),
		})
		return
	}

	if isFetch {
		if cl := resp.Header.Get("Content-Length"); cl != "" {
			if parsedLen, parseErr := strconv.ParseInt(strings.TrimSpace(cl), 10, 64); parseErr == nil && parsedLen > maxFetchBytes {
				writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{
					"error": "Upstream response too large",
				})
				return
			}
		}
	}

	dst := w.Header()
	dst.Set("X-Content-Type-Options", "nosniff")
	dst.Set("Content-Security-Policy", "sandbox; default-src 'none';")
	if isFetch {
		dst.Set("X-Final-Url", finalURL)
		dst.Set("Cache-Control", "no-store")
		for _, name := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"} {
			if value := resp.Header.Get(name); value != "" {
				dst.Set(name, value)
			}
		}
	} else {
		dst.Set("Content-Type", sanitizeSegmentContentType(resp.Header.Get("Content-Type")))
		dst.Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS, HEAD")
		dst.Set("Access-Control-Allow-Headers", "Content-Type, Range, Origin, Accept, User-Agent")
		dst.Set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Content-Type, Accept-Ranges")
		dst.Set("Cache-Control", "public, max-age=300")
		for _, name := range []string{"Content-Length", "Content-Range", "Accept-Ranges", "Last-Modified", "ETag"} {
			if value := resp.Header.Get(name); value != "" {
				dst.Set(name, value)
			}
		}
	}

	w.WriteHeader(resp.StatusCode)
	if req.Method == http.MethodHead || resp.Body == nil {
		return
	}

	bufPtr := copyBufPool.Get().(*[]byte)
	defer copyBufPool.Put(bufPtr)
	var reader io.Reader = resp.Body
	if isFetch {
		reader = io.LimitReader(resp.Body, maxFetchBytes)
	}
	_, _ = io.CopyBuffer(w, reader, *bufPtr)
}

func main() {
	cfg := loadConfig()
	handler := newProxyServer(cfg)
	addr := "127.0.0.1:" + cfg.Port

	srv := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       90 * time.Second,
	}

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)

	go func() {
		<-stop
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}()

	log.Printf("[segment-proxy] listening on %s", addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("[segment-proxy] server error: %v", err)
	}
}
