// QuickTalk - minimal Omegle-style random chat server
// Node.js + Express + Socket.io
// - Anonymous, no database
// - Random 1:1 pairing via a simple queue
// - Relays chat messages and WebRTC signaling (offer/answer/ICE)

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  // Some hosts (e.g. Mule Pages) do not support WebSocket upgrades.
  // Restrict to HTTP long-polling so the app works everywhere.
  transports: ['polling'],
  allowUpgrades: false
});

app.use(express.static(path.join(__dirname, 'public')));

// Health endpoint (useful for hosting platforms)
app.get('/health', (_req, res) => res.json({ ok: true }));

// --- Matching state (in-memory only, no persistence) ---
// waiting: array of socket ids waiting to be matched
// partners: Map socketId -> partnerSocketId
// profiles: Map socketId -> { name, gender }
const waiting = [];
const partners = new Map();
const profiles = new Map();

function removeFromWaiting(id) {
  const idx = waiting.indexOf(id);
  if (idx !== -1) waiting.splice(idx, 1);
}

function pair(a, b) {
  partners.set(a, b);
  partners.set(b, a);

  const pa = profiles.get(a) || {};
  const pb = profiles.get(b) || {};

  // Tell each side about their partner. We designate one as the "initiator"
  // for the WebRTC offer so both sides know who calls whom.
  io.to(a).emit('matched', { partner: { name: pb.name, gender: pb.gender }, initiator: true });
  io.to(b).emit('matched', { partner: { name: pa.name, gender: pa.gender }, initiator: false });
}

function tryMatch(id) {
  // Do not match with self / already paired
  if (partners.has(id)) return;
  // Pull any waiting socket that is still connected and not this one
  while (waiting.length) {
    const other = waiting.shift();
    if (other === id) continue;
    if (!io.sockets.sockets.get(other)) continue; // stale
    if (partners.has(other)) continue;
    pair(id, other);
    return;
  }
  // No one available yet -> join the queue
  if (!waiting.includes(id)) waiting.push(id);
}

function endChat(id, { notifyPartner = true, requeueSelf = false } = {}) {
  const partnerId = partners.get(id);
  if (partnerId) {
    partners.delete(id);
    partners.delete(partnerId);
    if (notifyPartner) {
      io.to(partnerId).emit('partner-left');
    }
  }
  removeFromWaiting(id);
  if (requeueSelf) tryMatch(id);
}

io.on('connection', (socket) => {
  socket.on('join', (data = {}) => {
    const name = String(data.name || 'Anonymous').slice(0, 24);
    const gender = ['Male', 'Female', 'Other'].includes(data.gender) ? data.gender : 'Other';
    profiles.set(socket.id, { name, gender });
    // Clean any prior state and try to match
    endChat(socket.id, { notifyPartner: true });
    tryMatch(socket.id);
  });

  socket.on('next', () => {
    // Leave current partner (notify them), then re-queue
    endChat(socket.id, { notifyPartner: true, requeueSelf: true });
  });

  socket.on('stop', () => {
    endChat(socket.id, { notifyPartner: true });
  });

  socket.on('chat-message', (msg) => {
    const partnerId = partners.get(socket.id);
    if (!partnerId) return;
    const text = String(msg || '').slice(0, 2000);
    if (!text) return;
    io.to(partnerId).emit('chat-message', text);
  });

  socket.on('typing', (isTyping) => {
    const partnerId = partners.get(socket.id);
    if (!partnerId) return;
    io.to(partnerId).emit('typing', !!isTyping);
  });

  // --- WebRTC signaling relay ---
  socket.on('signal', (payload) => {
    const partnerId = partners.get(socket.id);
    if (!partnerId) return;
    io.to(partnerId).emit('signal', payload);
  });

  socket.on('disconnect', () => {
    endChat(socket.id, { notifyPartner: true });
    profiles.delete(socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`QuickTalk listening on 0.0.0.0:${PORT}`);
});
