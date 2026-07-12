# QuickTalk

A minimal, Omegle-style anonymous random chat app with text chat and WebRTC video call.

- Anonymous — no login, no database, nothing stored
- Random 1:1 matching via a simple queue
- Real-time text chat via Socket.io
- Peer-to-peer video/audio via WebRTC (STUN only)
- `Next` to skip, `Stop` to end
- Mute mic / turn camera off
- Mobile responsive

## Project layout

```
quicktalk/
├── package.json
├── server.js            # Express + Socket.io + matching + signaling
└── public/
    ├── index.html       # Landing + chat UI
    ├── style.css
    └── app.js           # Client: Socket.io + WebRTC
```

## Run locally

Requires Node.js 18+.

```bash
cd quicktalk
npm install
npm start
```

Then open http://localhost:3000

Open a second browser (or an incognito window) and start a chat from both — they will pair up.

> Video chat requires HTTPS in production. `localhost` is exempt, so local testing works over plain HTTP.

## How it works

- Client fills a name + gender on the landing screen and picks Text-only or Text+Video.
- On `Start Chat`, the client opens a Socket.io connection and emits `join`.
- The server keeps a small in-memory waiting queue and pairs the next two waiting sockets.
- Once paired, the server tells one side it is the `initiator`. The initiator creates the WebRTC offer; the other answers. ICE candidates are relayed through the server.
- Chat text is relayed only between paired sockets. Nothing is persisted.
- `Next` re-queues you and notifies the current partner. `Stop` disconnects.

## Deploy

The app is a plain Node HTTP server with WebSockets, so any host that supports WebSockets works. It listens on `process.env.PORT || 3000`.

### Render.com (recommended, free tier works)

1. Push this folder to a GitHub repo.
2. On Render, click **New → Web Service** and pick the repo.
3. Environment: **Node**. Build Command: `npm install`. Start Command: `npm start`.
4. Instance type: Free. Click **Create Web Service**.
5. Render gives you a live URL like `https://quicktalk.onrender.com`.

### Railway.app

1. `railway init` → link the folder.
2. `railway up` — Railway detects Node, installs deps, runs `npm start`.
3. Add a public domain from the dashboard.

### Fly.io

```bash
fly launch     # accept Node detection, no database
fly deploy
```

> Vercel is **not** recommended for this app — its serverless functions do not maintain long-lived WebSocket connections. Use Render / Railway / Fly / any classic Node host.

### Custom / self-hosted

Any Node host works:

```bash
NODE_ENV=production PORT=3000 node server.js
```

Put it behind a TLS-terminating reverse proxy (Nginx, Caddy, Cloudflare) so the browser can reach it over HTTPS and getUserMedia is allowed.

## Notes on WebRTC

- The bundled STUN servers are Google + Twilio public STUN. For users behind strict NATs, add a TURN server (e.g. Coturn, Twilio Network Traversal, Metered). Extend `ICE_SERVERS` in `public/app.js`.
- No media ever passes through the server — only signaling.

## Privacy

- No accounts, no cookies, no logs of chat content.
- Name + gender only live in memory for the duration of the socket connection.
