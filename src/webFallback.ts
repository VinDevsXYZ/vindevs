import http from "node:http";

const asBool = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value?.trim() ?? "");

const host = process.env.FALLBACK_WEB_HOST?.trim() || "127.0.0.1";
const port =
    Number.parseInt(process.env.FALLBACK_WEB_PORT?.trim() ?? "", 10) || 3001;
const upstreamHost = process.env.FALLBACK_PROXY_HOST?.trim() || "127.0.0.1";
const upstreamPort =
    Number.parseInt(process.env.FALLBACK_PROXY_PORT?.trim() ?? "", 10) || 3000;
const upstreamTimeoutMs =
    Number.parseInt(process.env.FALLBACK_PROXY_TIMEOUT_MS?.trim() ?? "", 10) || 5000;

const shouldStartFallback =
    asBool(process.env.START_DEGRADED_WEB_FALLBACK) ||
    asBool(process.env.DEGRADED_WEB_FALLBACK_ENABLED);

const HOP_BY_HOP_HEADERS = new Set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
]);

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>VinDevs</title>
  <script>
    (() => {
      let mode = "dark";
      try { mode = localStorage.getItem("vindevs-color-mode") === "light" ? "light" : "dark"; }
      catch { mode = "dark"; }
      document.documentElement.setAttribute("data-color-mode", mode);
    })();
  </script>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b1020;
      --panel: rgba(15, 23, 42, 0.88);
      --line: rgba(148, 163, 184, 0.22);
      --text: #e5eefc;
      --muted: #9fb0cb;
      --accent: #5eead4;
      --accent-2: #f59e0b;
    }
    :root[data-color-mode="light"] {
      color-scheme: light;
      --bg: #ffffff;
      --panel: #ffffff;
      --line: rgba(0, 0, 0, 0.18);
      --text: #000000;
      --muted: rgba(0, 0, 0, 0.68);
      --accent: #000000;
      --accent-2: #000000;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background:
        radial-gradient(circle at top, rgba(94, 234, 212, 0.18), transparent 32%),
        radial-gradient(circle at bottom, rgba(245, 158, 11, 0.12), transparent 28%),
        var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, "Segoe UI", sans-serif;
      padding: 24px;
    }
    main {
      width: min(720px, 100%);
      padding: 32px;
      border: 1px solid var(--line);
      border-radius: 24px;
      background: var(--panel);
      backdrop-filter: blur(16px);
      box-shadow: 0 24px 80px rgba(0, 0, 0, 0.35);
    }
    .eyebrow {
      display: inline-flex;
      padding: 8px 12px;
      border-radius: var(--ds-radius-sm, 3px);
      background: rgba(94, 234, 212, 0.12);
      color: var(--accent);
      font-size: 12px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
    }
    h1 {
      margin: 18px 0 12px;
      font-size: clamp(36px, 7vw, 64px);
      line-height: 0.95;
    }
    p {
      margin: 0;
      color: var(--muted);
      font-size: 18px;
      line-height: 1.7;
      max-width: 56ch;
    }
    .status {
      margin-top: 28px;
      padding: 18px 20px;
      border: 1px solid var(--line);
      border-radius: 16px;
      background: rgba(15, 23, 42, 0.72);
    }
    .status strong {
      display: block;
      color: var(--text);
      margin-bottom: 8px;
    }
    .meta {
      margin-top: 18px;
      color: var(--muted);
      font-size: 14px;
    }
    code {
      color: var(--accent-2);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    :root[data-color-mode="light"] body,
    :root[data-color-mode="light"] main,
    :root[data-color-mode="light"] .status,
    :root[data-color-mode="light"] .eyebrow {
      background-image: none;
      box-shadow: none;
    }
    :root[data-color-mode="light"] .eyebrow {
      border: 1px solid var(--line);
      background: #ffffff;
      color: #000000;
    }
  </style>
</head>
<body>
  <main>
    <span class="eyebrow">Degraded Web Mode</span>
    <h1>VinDevs is online.</h1>
    <p>The primary database is currently unreachable, so the full app stack has been reduced to a lightweight web surface while background services recover.</p>
    <section class="status">
      <strong>Current status</strong>
      <p>The site is serving a safe fallback page instead of returning a gateway error. Core bot services may continue on internal infrastructure while the full web app remains limited.</p>
    </section>
    <p class="meta">Health endpoints: <code>/healthz</code> and <code>/readyz</code></p>
  </main>
</body>
</html>`;

const writeJson = (
    res: http.ServerResponse,
    status: number,
    payload: unknown
) => {
    res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-vindevs-degraded": "1",
    });
    res.end(JSON.stringify(payload));
};

const writeHtml = (req: http.IncomingMessage, res: http.ServerResponse) => {
    res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-vindevs-degraded": "1",
    });

    if (req.method?.toUpperCase() === "HEAD") {
        res.end();
        return;
    }

    res.end(html);
};

const filterHeaders = (
    headers: http.IncomingHttpHeaders
): http.OutgoingHttpHeaders => {
    const nextHeaders: http.OutgoingHttpHeaders = {};

    for (const [key, value] of Object.entries(headers)) {
        if (value == null) continue;
        if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
        nextHeaders[key] = value;
    }

    return nextHeaders;
};

const proxyRequest = (
    req: http.IncomingMessage,
    res: http.ServerResponse
) =>
    new Promise<boolean>((resolve) => {
        let settled = false;

        const finish = (value: boolean) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };

        const upstreamReq = http.request(
            {
                host: upstreamHost,
                port: upstreamPort,
                method: req.method,
                path: req.url,
                headers: filterHeaders(req.headers),
            },
            (upstreamRes) => {
                clearTimeout(timeout);
                res.writeHead(upstreamRes.statusCode ?? 502, filterHeaders(upstreamRes.headers));
                finish(true);
                upstreamRes.pipe(res);
            }
        );

        upstreamReq.on("error", (error) => {
            clearTimeout(timeout);
            if (!settled) {
                console.warn(
                    `[WEB FALLBACK] Upstream ${upstreamHost}:${upstreamPort} unavailable: ${
                        error instanceof Error ? error.message : String(error)
                    }`
                );
                finish(false);
            }
        });

        req.on("aborted", () => {
            upstreamReq.destroy(new Error("client aborted"));
        });

        const timeout = setTimeout(() => {
            upstreamReq.destroy(
                new Error(`upstream timeout after ${upstreamTimeoutMs}ms`)
            );
        }, upstreamTimeoutMs);
        timeout.unref?.();

        req.pipe(upstreamReq);
    });

const server = http.createServer((req, res) => {
    void (async () => {
        if (await proxyRequest(req, res)) {
            return;
        }

        const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

        if (url.pathname === "/healthz") {
            writeJson(res, 200, {
                success: true,
                status: "ok",
                degraded: true,
            });
            return;
        }

        if (url.pathname === "/readyz") {
            writeJson(res, 200, {
                success: true,
                status: "ready",
                degraded: true,
            });
            return;
        }

        writeHtml(req, res);
    })().catch((error) => {
        console.error("[WEB FALLBACK] Request handling failed:", error);
        if (res.headersSent) {
            res.destroy();
            return;
        }
        writeJson(res, 500, {
            success: false,
            error: "fallback_failed",
        });
    });
});

if (shouldStartFallback) {
    server.listen(port, host, () => {
        console.log(
            `[WEB FALLBACK] Listening on ${host}:${port} -> proxy ${upstreamHost}:${upstreamPort}`
        );
    });
} else {
    console.log(
        `[WEB FALLBACK] Disabled. Set START_DEGRADED_WEB_FALLBACK=1 or DEGRADED_WEB_FALLBACK_ENABLED=1 to enable it on ${host}:${port}.`
    );
}
