package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestSignatureParityWithNodeJSONStringify(t *testing.T) {
	// URL 包含 & 时，Go 必须不转义为 \u0026，与 Node JSON.stringify 完全一致
	rawURL := "https://vip.dytt-kan.com/ep1/seg.ts?a=1&b=2"
	ua := "Mozilla/5.0"
	expires := "1797754099"
	sig, err := computeSegmentSignature("secret-token", rawURL, ua, expires)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	payload, err := marshalJSONNoEscape([]string{rawURL, ua, expires})
	if err != nil {
		t.Fatalf("unexpected marshal error: %v", err)
	}
	wantPayload := `["https://vip.dytt-kan.com/ep1/seg.ts?a=1&b=2","Mozilla/5.0","1797754099"]`
	if string(payload) != wantPayload {
		t.Fatalf("payload mismatch:\ngot:  %s\nwant: %s", string(payload), wantPayload)
	}
	if sig == "" || strings.Contains(sig, "=") {
		t.Fatalf("expected raw base64url signature, got %q", sig)
	}
}

func TestHealthEndpoint(t *testing.T) {
	srv := newProxyServer(config{
		ProxyToken:   "tok-123",
		FetchToken:   "tok-123",
		FetchTimeout: 5 * time.Second,
	})

	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without auth, got %d", rec.Code)
	}

	req2 := httptest.NewRequest(http.MethodGet, "/health", nil)
	req2.Header.Set("Authorization", "Bearer tok-123")
	rec2 := httptest.NewRecorder()
	srv.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 with valid bearer, got %d", rec2.Code)
	}
}

func TestSegmentSignedAndTokenAuthAndRedirect(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/redirect.m3u8":
			http.Redirect(w, r, "/final.m3u8", http.StatusFound)
		case "/final.m3u8":
			w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
			_, _ = io.WriteString(w, "#EXTM3U\n#EXTINF:4,\nseg.ts\n#EXT-X-ENDLIST\n")
		case "/seg.ts":
			w.Header().Set("Content-Type", "video/mp2t")
			_, _ = io.WriteString(w, "ts-bytes")
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer upstream.Close()

	fixedNow := time.Unix(1797753200, 0)
	srv := newProxyServer(config{
		ProxyToken:   "tok-secret",
		FetchToken:   "tok-secret",
		FetchTimeout: 5 * time.Second,
		AllowPrivate: true,
	})
	srv.now = func() time.Time { return fixedNow }

	// 1. /fetch 带 token + 跟随重定向返回 X-Final-Url
	fetchParams := url.Values{
		"url":   {upstream.URL + "/redirect.m3u8"},
		"ua":    {"Mozilla/5.0"},
		"token": {"tok-secret"},
	}
	req := httptest.NewRequest(http.MethodGet, "/fetch?"+fetchParams.Encode(), nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /fetch, got %d: %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("X-Final-Url"); got != upstream.URL+"/final.m3u8" {
		t.Fatalf("unexpected X-Final-Url: %q", got)
	}

	// 2. /segment 支持 4 小时点播签名
	targetSeg := upstream.URL + "/seg.ts?k=1&v=2"
	expires := strconv.FormatInt(fixedNow.Unix()+4*60*60, 10)
	sig, err := computeSegmentSignature("tok-secret", targetSeg, "Mozilla/5.0", expires)
	if err != nil {
		t.Fatalf("sign failed: %v", err)
	}
	segParams := url.Values{
		"url":     {targetSeg},
		"ua":      {"Mozilla/5.0"},
		"expires": {expires},
		"sig":     {sig},
	}
	req2 := httptest.NewRequest(http.MethodGet, "/segment?"+segParams.Encode(), nil)
	rec2 := httptest.NewRecorder()
	srv.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 on signed /segment, got %d: %s", rec2.Code, rec2.Body.String())
	}
	if rec2.Body.String() != "ts-bytes" {
		t.Fatalf("unexpected segment body: %q", rec2.Body.String())
	}

	// 3. 过期签名返回 403
	expired := strconv.FormatInt(fixedNow.Unix()-1, 10)
	expiredSig, _ := computeSegmentSignature("tok-secret", targetSeg, "Mozilla/5.0", expired)
	segParams.Set("expires", expired)
	segParams.Set("sig", expiredSig)
	req3 := httptest.NewRequest(http.MethodGet, "/segment?"+segParams.Encode(), nil)
	rec3 := httptest.NewRecorder()
	srv.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on expired sig, got %d", rec3.Code)
	}
}

func TestSSRFGuards(t *testing.T) {
	cases := []struct {
		ip      string
		private bool
	}{
		{"127.0.0.1", true},
		{"10.0.0.1", true},
		{"169.254.169.254", true},
		{"172.16.0.1", true},
		{"192.168.1.1", true},
		{"100.64.0.1", true},
		{"224.0.0.1", true},
		{"::1", true},
		{"fc00::1", true},
		{"fe80::1", true},
		{"::ffff:127.0.0.1", true},
		{"1.1.1.1", false},
		{"8.8.8.8", false},
		{"2606:4700:4700::1111", false},
	}
	for _, tc := range cases {
		addr := netip.MustParseAddr(tc.ip)
		if got := isPrivateIP(addr); got != tc.private {
			t.Errorf("isPrivateIP(%s) = %v, want %v", tc.ip, got, tc.private)
		}
	}
	if !isForbiddenHost("localhost") || !isForbiddenHost("metadata.google.internal") || isForbiddenHost("vip.dytt-kan.com") {
		t.Fatalf("isForbiddenHost check failed")
	}
}
