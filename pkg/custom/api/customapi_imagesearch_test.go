package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

func TestExtractDuckDuckGoVQD(t *testing.T) {
	tests := []struct {
		name    string
		body    string
		want    string
		wantErr bool
	}{
		{
			name: "query param style",
			body: `<script>vqd=4-28590025493479378361892000121869367741&foo=bar</script>`,
			want: "4-28590025493479378361892000121869367741",
		},
		{
			name: "quoted style",
			body: `vqd='4-1234567890'`,
			want: "4-1234567890",
		},
		{
			name:    "missing vqd",
			body:    `<html><body>no token</body></html>`,
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := extractDuckDuckGoVQD(tt.body)
			if (err != nil) != tt.wantErr {
				t.Fatalf("extractDuckDuckGoVQD() error = %v, wantErr %v", err, tt.wantErr)
			}
			if got != tt.want {
				t.Fatalf("extractDuckDuckGoVQD() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestGetImageURLsFromDuckDuckGoWithBaseURL(t *testing.T) {
	t.Run("success via POST vqd and i.js", func(t *testing.T) {
		mux := http.NewServeMux()
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost {
				t.Fatalf("expected POST, got %s", r.Method)
			}
			if err := r.ParseForm(); err != nil {
				t.Fatal(err)
			}
			if got := r.FormValue("q"); got != `("Jane Doe") AV` {
				t.Fatalf("unexpected query form value: %q", got)
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`<html><script>vqd=4-99887766&</script></html>`))
		})
		mux.HandleFunc("/i.js", func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			if q.Get("vqd") != "4-99887766" {
				t.Fatalf("unexpected vqd: %q", q.Get("vqd"))
			}
			if q.Get("o") != "json" {
				t.Fatalf("unexpected o: %q", q.Get("o"))
			}
			if q.Get("p") != "-1" {
				t.Fatalf("unexpected p: %q", q.Get("p"))
			}
			if q.Get("q") != `("Jane Doe") AV` {
				t.Fatalf("unexpected q: %q", q.Get("q"))
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"results": []map[string]string{
					{"image": "https://example.com/img1.jpg"},
					{"image": "https://example.com/img2.jpg"},
					{"image": "https://example.com/img1.jpg"},
					{"image": ""},
				},
			})
		})

		srv := httptest.NewServer(mux)
		defer srv.Close()

		got, err := getImageURLsFromDuckDuckGoWithBaseURL(srv.URL, `("Jane Doe") AV`)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		want := []string{
			"https://example.com/img1.jpg",
			"https://example.com/img2.jpg",
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("got %v, want %v", got, want)
		}
	})

	t.Run("fallback to GET vqd when POST fails", func(t *testing.T) {
		mux := http.NewServeMux()
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodPost {
				w.WriteHeader(http.StatusAccepted)
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`vqd="4-55443322"`))
		})
		mux.HandleFunc("/i.js", func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Query().Get("vqd") != "4-55443322" {
				t.Fatalf("unexpected vqd: %q", r.URL.Query().Get("vqd"))
			}
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"results": []map[string]string{
					{"image": "https://example.com/fallback.jpg"},
				},
			})
		})

		srv := httptest.NewServer(mux)
		defer srv.Close()

		got, err := getImageURLsFromDuckDuckGoWithBaseURL(srv.URL, "test")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		want := []string{"https://example.com/fallback.jpg"}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("got %v, want %v", got, want)
		}
	})

	t.Run("returns error on 202 bot challenge", func(t *testing.T) {
		mux := http.NewServeMux()
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`vqd=4-1111`))
		})
		mux.HandleFunc("/i.js", func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"challenge":{"cc":"sre"}}`))
		})

		srv := httptest.NewServer(mux)
		defer srv.Close()

		_, err := getImageURLsFromDuckDuckGoWithBaseURL(srv.URL, "test")
		if err == nil {
			t.Fatal("expected error on 202 bot challenge, got nil")
		}
	})
}
