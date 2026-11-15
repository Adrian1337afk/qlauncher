// Minecraft server list ping (the same status request the multiplayer screen sends).
const net = require('net');
const dns = require('dns/promises');

const ADDRESS = /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}(:\d{1,5})?$/;

/** Throws unless `address` is `host` or `host:port`. Used before an address reaches the game's arguments. */
function check(address) {
  if (typeof address !== 'string' || !ADDRESS.test(address)) throw new Error('That is not a server address. Use a name like play.example.com or play.example.com:25565.');
  return address;
}

function varint(n) {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return Buffer.from(out);
}

/** Reads a varint at `pos`; returns [value, next position] or null when the buffer ends too early. */
function readVarint(buf, pos) {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    if (pos + i >= buf.length) return null;
    const b = buf[pos + i];
    value |= (b & 0x7f) << (7 * i);
    if (!(b & 0x80)) return [value >>> 0, pos + i + 1];
  }
  throw new Error('Bad reply from the server.');
}

const packet = (...parts) => { const body = Buffer.concat(parts); return Buffer.concat([varint(body.length), body]); };

/** Text of a chat component (string, or { text, extra }). */
function plain(c) {
  if (typeof c === 'string') return c;
  if (!c || typeof c !== 'object') return '';
  return (c.text || '') + (Array.isArray(c.extra) ? c.extra.map(plain).join('') : '');
}

/** Where to connect: an explicit port, else the SRV record, else 25565. */
async function resolve(address) {
  const [host, port] = check(address).split(':');
  if (port) return { host, port: Number(port) };
  const srv = await dns.resolveSrv(`_minecraft._tcp.${host}`).catch(() => []);
  return srv[0] ? { host: srv[0].name, port: srv[0].port } : { host, port: 25565 };
}

/** Status of a server: { online, players, max, version, motd, icon, ms }. Never throws for an offline server. */
async function ping(address, timeout = 4000) {
  const { host, port } = await resolve(address);
  return new Promise(done => {
    const started = Date.now();
    const sock = net.connect({ host, port });
    let buf = Buffer.alloc(0);
    const finish = r => { sock.destroy(); done(r); };
    sock.setTimeout(timeout, () => finish({ online: false }));
    sock.on('error', () => finish({ online: false }));
    sock.on('connect', () => {
      const name = Buffer.from(host, 'utf8');
      const p = Buffer.alloc(2);
      p.writeUInt16BE(port);
      // handshake (protocol -1 = "just asking"), next state 1 = status; then the status request
      sock.write(Buffer.concat([packet(varint(0), varint(-1), varint(name.length), name, p, varint(1)), packet(varint(0))]));
    });
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > 1 << 20) return finish({ online: false });
      try {
        const len = readVarint(buf, 0);
        if (!len || buf.length < len[1] + len[0]) return; // wait for the rest
        const id = readVarint(buf, len[1]);
        const size = readVarint(buf, id[1]);
        const j = JSON.parse(buf.toString('utf8', size[1], size[1] + size[0]));
        const icon = typeof j.favicon === 'string' && j.favicon.startsWith('data:image/png;base64,') ? j.favicon : null;
        finish({
          online: true, players: Number(j.players?.online) || 0, max: Number(j.players?.max) || 0,
          version: plain(j.version?.name).slice(0, 60), motd: plain(j.description).replace(/§./g, '').replace(/\s+/g, ' ').trim().slice(0, 200), icon, ms: Date.now() - started,
        });
      } catch { finish({ online: false }); }
    });
  });
}

module.exports = { ping, check };
