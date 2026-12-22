import { DurableObject } from "cloudflare:workers";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Webhook-Token, X-Sociabuzz-Token, Authorization",
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

function sanitizeToken(raw = "") {
  return String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);
}

/**
 * Per-streamer Hibernating WebSocket Relay Hub.
 * - Sleeps at 0 GB-s while idle between donations.
 * - Handles `ping` -> `pong` natively at edge without waking the Durable Object!
 * - Buffers recent donations briefly in SQLite if desktop app is reconnecting.
 */
export class RelayHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.recentPostTimestamps = [];
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS pending_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          payload TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )
      `);
    });
  }

  async fetch(request) {
    const url = new URL(request.url);

    // 1. Desktop LiveThree app connects via Hibernating WebSocket
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);

      // Flush any webhooks buffered in the last 3 minutes while desktop was reconnecting
      const cutoff = Date.now() - 180_000;
      try {
        const rows = this.ctx.storage.sql
          .exec("SELECT id, payload FROM pending_events WHERE created_at >= ? ORDER BY id ASC LIMIT 15", cutoff)
          .toArray();
        if (rows.length > 0) {
          for (const row of rows) {
            try {
              server.send(String(row.payload));
            } catch {}
          }
          this.ctx.storage.sql.exec("DELETE FROM pending_events");
        } else {
          this.ctx.storage.sql.exec("DELETE FROM pending_events WHERE created_at < ?", cutoff);
        }
      } catch {}

      try {
        server.send(JSON.stringify({ type: "relay_ready", at: Date.now() }));
      } catch {}

      return new Response(null, { status: 101, webSocket: client });
    }

    // 2. Incoming Webhook POST from SociaBuzz TRIBE / Saweria
    if (request.method === "POST") {
      const now = Date.now();
      this.recentPostTimestamps = this.recentPostTimestamps.filter((ts) => now - ts < 60_000);
      if (this.recentPostTimestamps.length >= 60) {
        return jsonResponse({ ok: false, error: "Rate limit exceeded (max 60/min)" }, 429);
      }
      this.recentPostTimestamps.push(now);

      let body = {};
      const ct = String(request.headers.get("content-type") || "").toLowerCase();
      try {
        if (ct.includes("application/json")) {
          body = await request.json();
        } else if (ct.includes("application/x-www-form-urlencoded")) {
          const form = await request.formData();
          for (const [k, v] of form.entries()) body[k] = typeof v === "string" ? v : "";
        } else {
          const text = await request.text();
          if (text) {
            try {
              body = JSON.parse(text);
            } catch {
              body = { rawText: text.slice(0, 2000) };
            }
          }
        }
      } catch {
        body = {};
      }

      const provider = String(url.searchParams.get("__provider") || "sociabuzz").toLowerCase();
      const queryObj = {};
      for (const [k, v] of url.searchParams.entries()) {
        if (!k.startsWith("__")) queryObj[k] = v;
      }
      const headerObj = {};
      for (const hk of ["x-webhook-token", "x-sociabuzz-token", "x-saweria-signature", "user-agent"]) {
        const hv = request.headers.get(hk);
        if (hv) headerObj[hk] = hv;
      }

      const packet = JSON.stringify({
        type: "webhook",
        provider,
        headers: headerObj,
        query: queryObj,
        body,
        receivedAt: now,
      });

      const sockets = this.ctx.getWebSockets();
      let delivered = 0;
      for (const ws of sockets) {
        try {
          ws.send(packet);
          delivered += 1;
        } catch {
          try {
            ws.close(1011, "send_failed");
          } catch {}
        }
      }

      if (delivered === 0) {
        try {
          this.ctx.storage.sql.exec("INSERT INTO pending_events (payload, created_at) VALUES (?, ?)", packet, now);
          this.ctx.storage.sql.exec(
            "DELETE FROM pending_events WHERE id NOT IN (SELECT id FROM pending_events ORDER BY id DESC LIMIT 15)"
          );
        } catch {}
      }

      return jsonResponse({
        ok: true,
        provider,
        delivered,
        queued: delivered === 0,
        at: now,
      });
    }

    return jsonResponse({
      ok: true,
      connectedClients: this.ctx.getWebSockets().length,
      at: Date.now(),
    });
  }

  webSocketMessage(ws, message) {
    if (message === "ping") {
      try {
        ws.send("pong");
      } catch {}
    }
  }

  webSocketClose(ws) {
    try {
      ws.close();
    } catch {}
  }

  webSocketError(ws) {
    try {
      ws.close();
    } catch {}
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (pathname === "/health" || pathname === "/api/health") {
      return jsonResponse({
        ok: true,
        service: "livethree-webhook-relay",
        mode: "personal-cloudflare-worker",
        at: Date.now(),
      });
    }

    if (pathname === "/" && request.method === "GET" && request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      const origin = url.origin;
      return new Response(
        `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LiveThree Personal Webhook Relay</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#09090b;color:#f4f4f5;font-family:system-ui,-apple-system,sans-serif;padding:20px}.card{max-width:560px;background:#18181b;border:1px solid #27272a;border-radius:18px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.5)}h1{margin:0 0 8px;font-size:20px;color:#34d399}p{margin:8px 0;font-size:14px;color:#a1a1aa;line-height:1.6}code{display:block;margin-top:12px;padding:12px;border-radius:10px;background:#09090b;border:1px solid #27272a;color:#38bdf8;font-size:13px;word-break:break-all}</style></head><body><div class="card"><h1>LiveThree Personal Webhook Relay Aktif!</h1><p>Server pribadi Cloudflare Anda sudah siap dipakai permanen (0 biaya bulanan). Salin alamat berikut lalu tempel ke menu <b>Notifikasi → Donasi → Mode A (Cloudflare Pribadi)</b> di aplikasi LiveThree:</p><code>${origin}</code></div></body></html>`,
        {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        }
      );
    }

    // WebSocket connection from LiveThree Desktop App: /ws?token=<token>
    if (pathname === "/ws" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const token = sanitizeToken(url.searchParams.get("token") || "");
      if (token.length < 8) {
        return jsonResponse({ ok: false, error: "Token relay tidak valid (min 8 karakter)." }, 401);
      }
      const stub = env.RELAY_HUB.getByName(`hub:${token}`);
      return stub.fetch(request);
    }

    // Webhook endpoints:
    //  - POST /api/donations/webhook/:provider?token=<token>
    //  - POST /webhook/:provider?token=<token>
    //  - POST /sociabuzz/:token  or  POST /saweria/:token
    if (request.method === "POST") {
      let provider = "sociabuzz";
      let pathToken = "";

      const m1 = pathname.match(/^\/(?:api\/donations\/)?webhook\/([a-z0-9_-]+)(?:\/([a-zA-Z0-9_-]+))?$/i);
      const m2 = pathname.match(/^\/(sociabuzz|saweria|custom)(?:\/([a-zA-Z0-9_-]+))?$/i);
      if (m1) {
        provider = m1[1].toLowerCase();
        pathToken = m1[2] || "";
      } else if (m2) {
        provider = m2[1].toLowerCase();
        pathToken = m2[2] || "";
      } else {
        return jsonResponse({ ok: false, error: "Endpoint webhook tidak dikenali." }, 404);
      }

      const token = sanitizeToken(
        url.searchParams.get("token") ||
          pathToken ||
          request.headers.get("x-webhook-token") ||
          request.headers.get("x-sociabuzz-token") ||
          ""
      );
      if (token.length < 8) {
        return jsonResponse({ ok: false, error: "Token webhook tidak valid atau kosong." }, 401);
      }

      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set("__provider", provider);
      const stub = env.RELAY_HUB.getByName(`hub:${token}`);
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    return jsonResponse({ ok: false, error: "Not Found" }, 404);
  },
};
