// Minimal, dependency-free WebSocket server (RFC 6455) — just enough for this demo:
// text frames both ways, ping/close handling, no extensions. Keeps `npm install`
// out of the quick-start. Swap for the `ws` package if you need more.

import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeText(str) {
  const payload = Buffer.from(str, 'utf8'), n = payload.length;
  const head = n < 126 ? Buffer.from([0x81, n])
    : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255])
      : (() => { const b = Buffer.alloc(10); b[0] = 0x81; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b; })();
  return Buffer.concat([head, payload]);
}

class Connection {
  constructor(socket, onMessage, onClose) {
    this.socket = socket; this.buf = Buffer.alloc(0); this.onMessage = onMessage;
    socket.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this.drain(); });
    socket.on('close', onClose);
    socket.on('error', () => socket.destroy());
  }

  send(text) { if (!this.socket.destroyed) this.socket.write(encodeText(text)); }

  drain() {
    while (this.buf.length >= 2) {
      const op = this.buf[0] & 0x0f, masked = this.buf[1] & 0x80;
      let len = this.buf[1] & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      const total = off + (masked ? 4 : 0) + len;
      if (this.buf.length < total) return;
      const mask = masked ? this.buf.subarray(off, off + 4) : null;
      const data = Buffer.from(this.buf.subarray(total - len, total));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(total);
      if (op === 0x1) this.onMessage(data.toString('utf8'));
      else if (op === 0x8) { this.socket.end(Buffer.from([0x88, 0])); return; }
      else if (op === 0x9) this.socket.write(Buffer.concat([Buffer.from([0x8a, data.length]), data]));
    }
  }
}

/** Attach a WebSocket endpoint at `path` to an http.Server. */
export function attachWebSocket(server, path, { onConnect, onMessage }) {
  const clients = new Set();
  server.on('upgrade', (req, socket) => {
    if (new URL(req.url, 'http://x').pathname !== path || !req.headers['sec-websocket-key']) return socket.destroy();
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64');
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'));
    socket.setNoDelay(true);
    const conn = new Connection(socket, (text) => onMessage?.(conn, text), () => clients.delete(conn));
    clients.add(conn);
    onConnect?.(conn);
  });
  return { broadcast: (text) => { for (const c of clients) c.send(text); }, clients };
}
