// Discord Rich Presence over Discord's local pipe. Does nothing when Discord is not running
// or no application ID is set (Settings > Discord).
const net = require('net');

let sock = null;
let ready = false;
let clientId = null;
let wanted = null; // activity to show once the pipe is ready

function frame(op, data) {
  const body = Buffer.from(JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

function push() {
  if (sock && ready) sock.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: wanted }, nonce: String(Date.now()) }));
}

function close() {
  sock?.destroy();
  sock = null;
  ready = false;
}

function connect(n = 0) {
  if (n > 9) return; // Discord is not running
  const s = net.connect(`\\\\?\\pipe\\discord-ipc-${n}`);
  s.once('connect', () => {
    sock = s;
    s.write(frame(0, { v: 1, client_id: clientId }));
    // the first reply is READY (or an error followed by a close)
    s.once('data', () => { ready = true; push(); });
    s.on('data', () => {});
    s.on('close', () => { if (sock === s) close(); });
  });
  s.once('error', () => { if (sock !== s) connect(n + 1); });
}

/** Shows `activity` ({ details, state, timestamps }) for the application `id`; an empty id switches presence off. */
function set(id, activity) {
  id = /^\d{15,22}$/.test(String(id || '')) ? String(id) : null;
  if (id !== clientId) { close(); clientId = id; }
  wanted = activity;
  if (!clientId) return;
  if (sock) push(); else connect();
}

module.exports = { set };
