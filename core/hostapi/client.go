// Package hostapi is the one path from the app to a Git host's API, the way
// gitexec is the one path to Git. It sends only to hosts its caller enabled,
// trusts and proxies as Git does for the same URL, backs off when a host
// asks, and keeps what it fetched in a Cache the app reads between
// refreshes.
package hostapi

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gspeager/current-client/core/git"
)

// Host is one the caller enabled.
type Host struct {
	// Name is the host as the user sees it in settings: the hostname, with its
	// port when the remote has one.
	Name string
	// API is the base URL of the host's API.
	API string
}

type TokenSource interface {
	Token(ctx context.Context, hostName string) (string, error)
}

// AuthorizationSource is a TokenSource that writes the whole Authorization
// header, for an API that doesn't take a bearer token, such as Jira Cloud's
// basic auth with an email and an API token. "" sends none.
type AuthorizationSource interface {
	Authorization(ctx context.Context, hostName string) (string, error)
}

// Transport is what tests hand in instead of a real connection, so the app
// never needs net/http itself.
type Transport = http.RoundTripper

type Options struct {
	// Enabled is asked before every request; the caller decides from its
	// own settings. Nil enables nothing.
	Enabled func(hostName string) bool
	// Tokens is nil for unauthenticated requests.
	Tokens TokenSource
	// Transport replaces the one built from Git's configuration; tests use it.
	Transport Transport
	// Timeout bounds each request; zero means 30 seconds.
	Timeout time.Duration
	// PageCap bounds GetPages; zero means 10 pages.
	PageCap int
	// Gate is asked before each request to an enabled host. An error refuses
	// it: nothing is sent, and Observe sees the error with no answer.
	Gate func(context.Context, Host) error
	// Observe is called after each request that reached the network or a Gate.
	Observe func(context.Context, Observed)
}

// Observed is one request: the host's status, or 0 and the error when there
// was no answer. Address is the host and port it went to; Path leaves out the
// query.
type Observed struct {
	Host    Host
	Address string
	Method  string
	Path    string
	Status  int
	Err     error
}

type Client struct {
	opts  Options
	Cache *Cache

	mu      sync.Mutex
	clients map[string]*http.Client
	waitFor map[string]time.Time
	status  map[string]*HostStatus
}

type HostStatus struct {
	LastRequest time.Time
	InFlight    int
	// Remaining, Limit and ResetAt are the rate limit budget the host's last
	// answer reported; Limit is 0 when it reported none.
	Remaining int
	Limit     int
	ResetAt   time.Time
}

func New(opts Options) *Client {
	if opts.Enabled == nil {
		opts.Enabled = func(string) bool { return false }
	}
	if opts.Timeout == 0 {
		opts.Timeout = 30 * time.Second
	}
	if opts.PageCap == 0 {
		opts.PageCap = 10
	}
	return &Client{opts: opts, Cache: NewCache(), clients: map[string]*http.Client{}, waitFor: map[string]time.Time{}, status: map[string]*HostStatus{}}
}

func (c *Client) Status(hostName string) HostStatus {
	c.mu.Lock()
	defer c.mu.Unlock()
	if status, ok := c.status[hostName]; ok {
		return *status
	}
	return HostStatus{}
}

func (c *Client) observe(ctx context.Context, host Host, req *http.Request, status int, err error) {
	if c.opts.Observe != nil {
		c.opts.Observe(ctx, Observed{Host: host, Address: req.URL.Host, Method: req.Method, Path: req.URL.Path, Status: status, Err: err})
	}
}

func (c *Client) track(hostName string, delta int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	status, ok := c.status[hostName]
	if !ok {
		status = &HostStatus{}
		c.status[hostName] = status
	}
	status.InFlight += delta
	if delta > 0 {
		status.LastRequest = time.Now()
	}
}

type Response struct {
	Status int
	Header http.Header
	Body   []byte
}

var ErrNotEnabled = errors.New("host integration is off")

// HostError is an answer the host gave that the caller can't use. It carries
// the status and never the response body.
type HostError struct {
	Host   string
	Status int
	// Scope is set by a caller that knows which token scope the request needed,
	// so a 403 can name it; Permission, when the host also has fine-grained
	// tokens, is what such a token needs instead.
	Scope      string
	Permission string
}

func (e *HostError) Error() string {
	switch e.Status {
	case http.StatusUnauthorized:
		return fmt.Sprintf("The token for %s was rejected. Update it in Settings → Integrations.", e.Host)
	case http.StatusForbidden:
		if e.Permission != "" {
			return fmt.Sprintf("The token for %s lacks the %s scope this needs, or for a fine-grained token, %s. Update it in Settings → Integrations.", e.Host, e.Scope, e.Permission)
		}
		if e.Scope != "" {
			return fmt.Sprintf("The token for %s lacks the %s scope this needs. Update it in Settings → Integrations.", e.Host, e.Scope)
		}
		return fmt.Sprintf("%s refused this: the token lacks permission. Check its scopes in Settings → Integrations.", e.Host)
	}
	return fmt.Sprintf("%s answered %d %s", e.Host, e.Status, http.StatusText(e.Status))
}

// RateLimitError says the host asked for a pause; requests to it fail with
// the same error, without being sent, until Until.
type RateLimitError struct {
	Host  string
	Until time.Time
}

func (e *RateLimitError) Error() string {
	return fmt.Sprintf("%s asked to wait until %s", e.Host, e.Until.Format(time.Kitchen))
}

// UnreachableError says no connection to the host could be made, so nothing
// was sent and asking again is safe.
type UnreachableError struct {
	Host   string
	Reason string
	err    error
}

func (e *UnreachableError) Error() string {
	return fmt.Sprintf("Can't reach %s: %s. Check your connection or VPN.", e.Host, e.Reason)
}

func (e *UnreachableError) Unwrap() error { return e.err }

const (
	maxBody    = 16 << 20
	maxBackoff = time.Hour
)

func (c *Client) Get(ctx context.Context, host Host, path string, query url.Values) (*Response, error) {
	req, err := http.NewRequest(http.MethodGet, apiURL(host, path, query), nil)
	if err != nil {
		return nil, err
	}
	return c.Do(ctx, host, req)
}

func (c *Client) GetJSON(ctx context.Context, host Host, path string, query url.Values, out any) error {
	resp, err := c.Get(ctx, host, path, query)
	if err != nil {
		return err
	}
	return DecodeJSON(resp, out)
}

// PostJSON's out may be nil.
func (c *Client) PostJSON(ctx context.Context, host Host, path string, body, out any) error {
	return c.RequestJSON(ctx, host, http.MethodPost, path, body, out)
}

// RequestJSON is PostJSON with the method chosen, for a host whose writes
// are a PATCH or a PUT.
func (c *Client) RequestJSON(ctx context.Context, host Host, method, path string, body, out any) error {
	encoded, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequest(method, apiURL(host, path, nil), bytes.NewReader(encoded))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.Do(ctx, host, req)
	if err != nil || out == nil {
		return err
	}
	return DecodeJSON(resp, out)
}

func DecodeJSON(resp *Response, out any) error {
	if err := json.Unmarshal(resp.Body, out); err != nil {
		return fmt.Errorf("the host's answer wasn't the JSON expected: %w", err)
	}
	return nil
}

// GetPages follows the Link rel="next" header both GitHub and GitLab send,
// calling each per page, and stops at the page cap; truncated says it did.
// A next link that leaves the API address is not followed.
func (c *Client) GetPages(ctx context.Context, host Host, path string, query url.Values, each func(*Response) error) (truncated bool, err error) {
	next := apiURL(host, path, query)
	for page := 0; next != ""; page++ {
		if page == c.opts.PageCap {
			return true, nil
		}
		req, err := http.NewRequest(http.MethodGet, next, nil)
		if err != nil {
			return false, err
		}
		resp, err := c.Do(ctx, host, req)
		if err != nil {
			return false, err
		}
		if err := each(resp); err != nil {
			return false, err
		}
		next = nextLink(resp.Header)
		if next != "" && !underAPI(host, next) {
			return false, nil
		}
	}
	return false, nil
}

// GetAll decodes every page GetPages follows into one list.
func GetAll[T any](ctx context.Context, c *Client, host Host, path string, query url.Values) (items []T, truncated bool, err error) {
	truncated, err = c.GetPages(ctx, host, path, query, func(resp *Response) error {
		var page []T
		if err := DecodeJSON(resp, &page); err != nil {
			return err
		}
		items = append(items, page...)
		return nil
	})
	return items, truncated, err
}

// GetPage decodes one page; more says the host has another after it.
func GetPage[T any](ctx context.Context, c *Client, host Host, path string, query url.Values) (items []T, more bool, err error) {
	resp, err := c.Get(ctx, host, path, query)
	if err != nil {
		return nil, false, err
	}
	if err := DecodeJSON(resp, &items); err != nil {
		return nil, false, err
	}
	return items, nextLink(resp.Header) != "", nil
}

// Do refuses, before any connection, a host the caller hasn't enabled and a
// URL outside the host's API address. An answer of 400 or more is a
// HostError, so a caller can still tell a 404 apart.
func (c *Client) Do(ctx context.Context, host Host, req *http.Request) (*Response, error) {
	if !c.opts.Enabled(host.Name) {
		return nil, fmt.Errorf("%s: %w", host.Name, ErrNotEnabled)
	}
	if !underAPI(host, req.URL.String()) {
		return nil, fmt.Errorf("%s is outside %s's API address", req.URL.Redacted(), host.Name)
	}
	if until, ok := c.waiting(host.Name); ok {
		return nil, &RateLimitError{Host: host.Name, Until: until}
	}
	// Before authorize, since a credential helper can reach the network too.
	if c.opts.Gate != nil {
		if err := c.opts.Gate(ctx, host); err != nil {
			c.observe(ctx, host, req, 0, err)
			return nil, fmt.Errorf("%s: %w", host.Name, err)
		}
	}
	if err := c.authorize(ctx, host.Name, req); err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	// Built before the deadline: reading Git's HTTP configuration is setup,
	// not the host's answer, and must not use up the request's time.
	httpClient, err := c.httpClient(ctx, host)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, c.opts.Timeout)
	defer cancel()
	c.track(host.Name, 1)
	defer c.track(host.Name, -1)
	raw, err := httpClient.Do(req.WithContext(ctx))
	status := 0
	if raw != nil {
		status = raw.StatusCode
	}
	c.observe(ctx, host, req, status, err)
	if err != nil {
		if unreachable := unreachableError(host.Name, err); unreachable != nil {
			return nil, unreachable
		}
		return nil, fmt.Errorf("%s: %w", host.Name, plainError(err))
	}
	defer raw.Body.Close()
	body, err := io.ReadAll(io.LimitReader(raw.Body, maxBody))
	if err != nil {
		return nil, fmt.Errorf("%s: reading the answer: %w", host.Name, plainError(err))
	}
	resp := &Response{Status: raw.StatusCode, Header: raw.Header, Body: body}
	c.noteBudget(host.Name, raw.Header)

	if resp.Status == http.StatusTooManyRequests ||
		(resp.Status == http.StatusForbidden && raw.Header.Get("X-RateLimit-Remaining") == "0") {
		until := c.backOff(host.Name, raw.Header)
		return nil, &RateLimitError{Host: host.Name, Until: until}
	}
	if resp.Status == http.StatusUnauthorized {
		if forgetter, ok := c.opts.Tokens.(interface{ Forget(string) }); ok {
			forgetter.Forget(host.Name)
		}
	}
	if resp.Status >= 400 {
		return nil, &HostError{Host: host.Name, Status: resp.Status}
	}
	return resp, nil
}

func (c *Client) authorize(ctx context.Context, hostName string, req *http.Request) error {
	if source, ok := c.opts.Tokens.(AuthorizationSource); ok {
		header, err := source.Authorization(ctx, hostName)
		if err == nil && header != "" {
			req.Header.Set("Authorization", header)
		}
		return err
	}
	if c.opts.Tokens == nil {
		return nil
	}
	token, err := c.opts.Tokens.Token(ctx, hostName)
	if err == nil && token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	return err
}

// Forget drops everything held for a host turned off: its transport, any
// pause it asked for, and what was cached from it.
func (c *Client) Forget(hostName string) {
	c.mu.Lock()
	delete(c.clients, hostName)
	delete(c.waitFor, hostName)
	delete(c.status, hostName)
	c.mu.Unlock()
	c.Cache.ClearHost(hostName)
}

func (c *Client) waiting(hostName string) (time.Time, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	until, ok := c.waitFor[hostName]
	if !ok || !time.Now().Before(until) {
		delete(c.waitFor, hostName)
		return time.Time{}, false
	}
	return until, true
}

// noteBudget keeps the budget GitHub (X-RateLimit-*) or GitLab
// (RateLimit-*) reports with each answer.
func (c *Client) noteBudget(hostName string, header http.Header) {
	for _, prefix := range []string{"X-RateLimit-", "RateLimit-"} {
		limit, err := strconv.Atoi(header.Get(prefix + "Limit"))
		if err != nil || limit <= 0 {
			continue
		}
		remaining, _ := strconv.Atoi(header.Get(prefix + "Remaining"))
		var resetAt time.Time
		if epoch, err := strconv.ParseInt(header.Get(prefix+"Reset"), 10, 64); err == nil {
			resetAt = time.Unix(epoch, 0)
		}
		c.mu.Lock()
		if status, ok := c.status[hostName]; ok {
			status.Limit, status.Remaining, status.ResetAt = limit, remaining, resetAt
		}
		c.mu.Unlock()
		return
	}
}

// backOff reads Retry-After (seconds or an HTTP date), then GitHub's
// X-RateLimit-Reset or GitLab's RateLimit-Reset (Unix seconds), and waits a
// minute when the host gave neither; never longer than an hour.
func (c *Client) backOff(hostName string, header http.Header) time.Time {
	now := time.Now()
	wait := time.Minute
	if v := header.Get("Retry-After"); v != "" {
		if seconds, err := strconv.Atoi(v); err == nil {
			wait = time.Duration(seconds) * time.Second
		} else if at, err := http.ParseTime(v); err == nil {
			wait = at.Sub(now)
		}
	} else {
		for _, key := range []string{"X-RateLimit-Reset", "RateLimit-Reset"} {
			if epoch, err := strconv.ParseInt(header.Get(key), 10, 64); err == nil {
				wait = time.Unix(epoch, 0).Sub(now)
				break
			}
		}
	}
	wait = max(time.Second, min(wait, maxBackoff))
	until := now.Add(wait)
	c.mu.Lock()
	c.waitFor[hostName] = until
	c.mu.Unlock()
	return until
}

func (c *Client) httpClient(ctx context.Context, host Host) (*http.Client, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if client, ok := c.clients[host.Name]; ok {
		return client, nil
	}
	transport := c.opts.Transport
	if transport == nil {
		var err error
		if transport, err = transportFor(ctx, host.API); err != nil {
			return nil, err
		}
	}
	client := &http.Client{Transport: transport}
	c.clients[host.Name] = client
	return client, nil
}

// transportFor trusts and proxies as Git does for the API address: its CA
// file or directory instead of the system store when configured, its proxy
// before the environment's. http.sslVerify=false is reported through
// git.HTTPConfigFor for Settings to warn about; verification stays on.
func transportFor(ctx context.Context, apiURL string) (*http.Transport, error) {
	cfg, err := git.HTTPConfigFor(ctx, "", apiURL)
	if err != nil {
		return nil, err
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	if cfg.Proxy != "" {
		proxyURL, err := url.Parse(cfg.Proxy)
		if err != nil {
			return nil, fmt.Errorf("http.proxy in Git's configuration isn't a URL: %w", err)
		}
		transport.Proxy = http.ProxyURL(proxyURL)
	}
	if cfg.CAInfo != "" || cfg.CAPath != "" {
		pool, err := certPool(cfg.CAInfo, cfg.CAPath)
		if err != nil {
			return nil, err
		}
		transport.TLSClientConfig = &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}
	}
	return transport, nil
}

func certPool(caInfo, caPath string) (*x509.CertPool, error) {
	pool := x509.NewCertPool()
	var files []string
	if caInfo != "" {
		files = append(files, caInfo)
	}
	if caPath != "" {
		entries, err := os.ReadDir(caPath)
		if err != nil {
			return nil, fmt.Errorf("http.sslCAPath: %w", err)
		}
		for _, entry := range entries {
			if !entry.IsDir() {
				files = append(files, filepath.Join(caPath, entry.Name()))
			}
		}
	}
	for _, file := range files {
		pem, err := os.ReadFile(file)
		if err != nil {
			return nil, fmt.Errorf("reading Git's certificate authority: %w", err)
		}
		pool.AppendCertsFromPEM(pem)
	}
	return pool, nil
}

func apiURL(host Host, path string, query url.Values) string {
	u := strings.TrimRight(host.API, "/") + "/" + strings.TrimLeft(path, "/")
	if len(query) > 0 {
		u += "?" + query.Encode()
	}
	return u
}

func underAPI(host Host, rawURL string) bool {
	api, err := url.Parse(host.API)
	if err != nil {
		return false
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	return u.Scheme == api.Scheme && u.Host == api.Host &&
		strings.HasPrefix(u.Path, strings.TrimRight(api.Path, "/")+"/")
}

func nextLink(header http.Header) string {
	for _, link := range header.Values("Link") {
		for _, part := range strings.Split(link, ",") {
			target, params, _ := strings.Cut(strings.TrimSpace(part), ";")
			if strings.Contains(params, `rel="next"`) {
				return strings.Trim(strings.TrimSpace(target), "<>")
			}
		}
	}
	return ""
}

func unreachableError(hostName string, err error) error {
	var opErr *net.OpError
	if errors.Is(err, context.DeadlineExceeded) || !errors.As(err, &opErr) {
		return nil
	}
	reason := opErr.Err.Error()
	var dnsErr *net.DNSError
	switch {
	case opErr.Op == "proxyconnect":
		reason = "the proxy did not answer"
	case opErr.Op != "dial":
		return nil
	case errors.As(err, &dnsErr):
		reason = "its address was not found"
	}
	return &UnreachableError{Host: hostName, Reason: reason, err: err}
}

// plainError keeps a transport failure readable and free of anything but
// the cause: a timeout, a refused connection, a certificate problem.
func plainError(err error) error {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		err = urlErr.Err
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return errors.New("no answer in time")
	}
	return err
}
