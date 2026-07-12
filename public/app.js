// QuickTalk client
// - Socket.io for signaling and chat
// - WebRTC for peer-to-peer video/audio

(() => {
  const $ = (id) => document.getElementById(id);

  // Landing
  const landing = $('landing');
  const joinForm = $('joinForm');
  const nameInput = $('name');
  const genderSelect = $('gender');

  // Chat
  const chatScreen = $('chat');
  const statusEl = $('status');
  const nextBtn = $('nextBtn');
  const stopBtn = $('stopBtn');
  const messagesEl = $('messages');
  const typingEl = $('typing');
  const msgForm = $('msgForm');
  const msgInput = $('msgInput');
  const remoteVideo = $('remoteVideo');
  const localVideo = $('localVideo');
  const remoteTag = $('remoteTag');
  const micBtn = $('micBtn');
  const camBtn = $('camBtn');
  const mediaControls = $('mediaControls');
  const stage = document.querySelector('.stage');

  let socket = null;
  let pc = null;
  let localStream = null;
  let partnerInfo = null;
  let iAmInitiator = false;
  let videoMode = false;
  let profile = { name: '', gender: '' };
  let micEnabled = true;
  let camEnabled = true;
  let pendingCandidates = [];

  const ICE_SERVERS = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' }
    ]
  };

  // ---------- UI helpers ----------
  function setStatus(text, cls) {
    statusEl.textContent = text;
    statusEl.className = 'status ' + (cls || '');
  }

  function addMessage(text, who) {
    const div = document.createElement('div');
    div.className = 'msg ' + who;
    div.textContent = text;
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function clearMessages() {
    messagesEl.innerHTML = '';
  }

  function showChatScreen() {
    landing.classList.add('hidden');
    chatScreen.classList.remove('hidden');
    if (!videoMode) {
      stage.classList.add('text-only');
      mediaControls.style.display = 'none';
    } else {
      stage.classList.remove('text-only');
      mediaControls.style.display = 'flex';
    }
  }

  // ---------- Media ----------
  async function ensureLocalMedia() {
    if (!videoMode) return null;
    if (localStream) return localStream;
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      localVideo.srcObject = localStream;
      return localStream;
    } catch (err) {
      addMessage('Camera/microphone access was blocked. Continuing in text-only.', 'system');
      videoMode = false;
      stage.classList.add('text-only');
      mediaControls.style.display = 'none';
      return null;
    }
  }

  function stopLocalMedia() {
    if (localStream) {
      localStream.getTracks().forEach(t => t.stop());
      localStream = null;
      localVideo.srcObject = null;
    }
  }

  // ---------- WebRTC ----------
  function createPeerConnection() {
    closePeerConnection();
    pc = new RTCPeerConnection(ICE_SERVERS);

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        socket.emit('signal', { type: 'ice', candidate: e.candidate });
      }
    };

    pc.ontrack = (e) => {
      if (remoteVideo.srcObject !== e.streams[0]) {
        remoteVideo.srcObject = e.streams[0];
      }
    };

    if (localStream) {
      localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
    }

    return pc;
  }

  function closePeerConnection() {
    if (pc) {
      try { pc.ontrack = null; pc.onicecandidate = null; pc.close(); } catch (_) {}
      pc = null;
    }
    remoteVideo.srcObject = null;
    pendingCandidates = [];
  }

  async function startCallAsInitiator() {
    if (!videoMode) return;
    await ensureLocalMedia();
    createPeerConnection();
    const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
    await pc.setLocalDescription(offer);
    socket.emit('signal', { type: 'offer', sdp: pc.localDescription });
  }

  async function handleSignal(payload) {
    if (!payload) return;
    try {
      if (payload.type === 'offer') {
        if (!videoMode) return; // partner has video but we don't; ignore
        await ensureLocalMedia();
        createPeerConnection();
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        // Flush any queued ICE candidates
        for (const c of pendingCandidates) {
          try { await pc.addIceCandidate(c); } catch (_) {}
        }
        pendingCandidates = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('signal', { type: 'answer', sdp: pc.localDescription });
      } else if (payload.type === 'answer') {
        if (!pc) return;
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        for (const c of pendingCandidates) {
          try { await pc.addIceCandidate(c); } catch (_) {}
        }
        pendingCandidates = [];
      } else if (payload.type === 'ice') {
        const cand = new RTCIceCandidate(payload.candidate);
        if (pc && pc.remoteDescription && pc.remoteDescription.type) {
          try { await pc.addIceCandidate(cand); } catch (_) {}
        } else {
          pendingCandidates.push(cand);
        }
      }
    } catch (err) {
      console.warn('signal error', err);
    }
  }

  // ---------- Socket wiring ----------
  function connectSocket() {
    // Force HTTP long-polling only — some hosts (e.g. Mule Pages) block WebSocket upgrades.
    socket = io({ transports: ['polling'], upgrade: false });

    socket.on('connect', () => {
      setStatus('Searching for a stranger…', 'searching');
      socket.emit('join', profile);
    });

    socket.on('disconnect', () => {
      setStatus('Disconnected', 'ended');
    });

    socket.on('matched', async ({ partner, initiator }) => {
      partnerInfo = partner || { name: 'Stranger', gender: '—' };
      iAmInitiator = !!initiator;
      remoteTag.textContent = `${partnerInfo.name} • ${partnerInfo.gender}`;
      clearMessages();
      addMessage(`You are now chatting with ${partnerInfo.name}. Say hi!`, 'system');
      setStatus(`Connected — ${partnerInfo.name}`, 'matched');
      typingEl.textContent = '';
      closePeerConnection();
      if (videoMode) {
        await ensureLocalMedia();
        if (iAmInitiator) {
          await startCallAsInitiator();
        }
      }
    });

    socket.on('partner-left', () => {
      addMessage('Stranger left the chat.', 'system');
      setStatus('Stranger left. Click Next to find someone.', 'ended');
      closePeerConnection();
      typingEl.textContent = '';
    });

    socket.on('chat-message', (text) => {
      addMessage(text, 'them');
    });

    socket.on('typing', (isTyping) => {
      typingEl.textContent = isTyping ? `${partnerInfo?.name || 'Stranger'} is typing…` : '';
    });

    socket.on('signal', handleSignal);
  }

  // ---------- Events ----------
  joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    const gender = genderSelect.value;
    if (!name || !gender) return;
    profile = { name, gender };
    const modeVal = document.querySelector('input[name="mode"]:checked')?.value || 'text';
    videoMode = modeVal === 'video';

    showChatScreen();
    setStatus('Connecting…', 'searching');

    if (videoMode) {
      await ensureLocalMedia();
    }
    connectSocket();
  });

  msgForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = msgInput.value.trim();
    if (!text || !socket) return;
    socket.emit('chat-message', text);
    addMessage(text, 'me');
    msgInput.value = '';
    socket.emit('typing', false);
  });

  let typingTimer = null;
  msgInput.addEventListener('input', () => {
    if (!socket) return;
    socket.emit('typing', true);
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => socket.emit('typing', false), 1200);
  });

  nextBtn.addEventListener('click', () => {
    if (!socket) return;
    closePeerConnection();
    clearMessages();
    typingEl.textContent = '';
    setStatus('Searching for a stranger…', 'searching');
    socket.emit('next');
  });

  stopBtn.addEventListener('click', () => {
    if (socket) {
      socket.emit('stop');
      socket.disconnect();
      socket = null;
    }
    closePeerConnection();
    stopLocalMedia();
    clearMessages();
    typingEl.textContent = '';
    // Back to landing
    chatScreen.classList.add('hidden');
    landing.classList.remove('hidden');
    setStatus('Idle');
  });

  micBtn.addEventListener('click', () => {
    if (!localStream) return;
    micEnabled = !micEnabled;
    localStream.getAudioTracks().forEach(t => t.enabled = micEnabled);
    micBtn.textContent = micEnabled ? '🎤 Mic' : '🔇 Muted';
    micBtn.classList.toggle('off', !micEnabled);
  });

  camBtn.addEventListener('click', () => {
    if (!localStream) return;
    camEnabled = !camEnabled;
    localStream.getVideoTracks().forEach(t => t.enabled = camEnabled);
    camBtn.textContent = camEnabled ? '🎥 Cam' : '📷 Off';
    camBtn.classList.toggle('off', !camEnabled);
  });

  // Cleanup on page unload
  window.addEventListener('beforeunload', () => {
    try { socket && socket.disconnect(); } catch (_) {}
    closePeerConnection();
    stopLocalMedia();
  });
})();
