import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ADMIN_COOKIE_NAME,
  VISITOR_COOKIE_NAME,
  verifyAdminToken,
  verifyVisitorToken,
} from './security.js';

interface AuthedSocket extends WebSocket {
  role?: 'admin' | 'visitor';
  visitorSessionId?: string;
  adminEmail?: string;
  isAlive?: boolean;
}

const adminClients = new Set<AuthedSocket>();
const visitorClients = new Map<string, Set<AuthedSocket>>();

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

let wss: WebSocketServer | null = null;

export function attachRealtimeWebSocket(server: HttpServer) {
  if (wss) return wss;
  wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (req: IncomingMessage, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws') {
        return;
      }

      const cookies = parseCookies(req.headers.cookie);
      const roleQuery = url.searchParams.get('role');

      if (roleQuery === 'admin') {
        const adminToken = cookies[ADMIN_COOKIE_NAME];
        const admin = adminToken ? await verifyAdminToken(adminToken) : null;
        if (!admin) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        wss!.handleUpgrade(req, socket, head, (ws) => {
          const client = ws as AuthedSocket;
          client.role = 'admin';
          client.adminEmail = admin.email;
          client.isAlive = true;
          adminClients.add(client);

          client.on('pong', () => {
            client.isAlive = true;
          });
          client.on('close', () => {
            adminClients.delete(client);
          });
          client.send(JSON.stringify({ event: 'ws:connected', data: { role: 'admin', email: admin.email } }));
        });
        return;
      }

      const visitorToken = cookies[VISITOR_COOKIE_NAME];
      const visitor = visitorToken ? await verifyVisitorToken(visitorToken) : null;
      if (!visitor) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss!.handleUpgrade(req, socket, head, (ws) => {
        const client = ws as AuthedSocket;
        client.role = 'visitor';
        client.visitorSessionId = visitor.sessionId;
        client.isAlive = true;
        if (!visitorClients.has(visitor.sessionId)) {
          visitorClients.set(visitor.sessionId, new Set());
        }
        visitorClients.get(visitor.sessionId)!.add(client);

        client.on('pong', () => {
          client.isAlive = true;
        });
        client.on('close', () => {
          const set = visitorClients.get(visitor.sessionId!);
          if (set) {
            set.delete(client);
            if (set.size === 0) visitorClients.delete(visitor.sessionId!);
          }
        });
        client.send(
          JSON.stringify({
            event: 'ws:connected',
            data: { role: 'visitor', sessionId: visitor.sessionId, status: visitor.status },
          })
        );
      });
    } catch {
      socket.destroy();
    }
  });

  const heartbeat = setInterval(() => {
    if (!wss) return;
    for (const client of adminClients) {
      if (client.isAlive === false) {
        client.terminate();
        adminClients.delete(client);
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
    for (const [sid, set] of visitorClients.entries()) {
      for (const client of set) {
        if (client.isAlive === false) {
          client.terminate();
          set.delete(client);
          continue;
        }
        client.isAlive = false;
        client.ping();
      }
      if (set.size === 0) visitorClients.delete(sid);
    }
  }, 30000);

  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}

export function broadcastToAdmins(event: string, data: unknown) {
  const payload = JSON.stringify({ event, data, ts: Date.now() });
  for (const client of adminClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

export function broadcastToVisitorSession(sessionId: string, event: string, data: unknown) {
  const set = visitorClients.get(sessionId);
  if (!set) return;
  const payload = JSON.stringify({ event, data, ts: Date.now() });
  for (const client of set) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}
