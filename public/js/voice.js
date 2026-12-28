/* WebRTC 语音通话（信令走 Socket.IO 中转） */
window.Voice = (() => {
  let socket = null;
  let pc = null;
  let localStream = null;
  let remoteAudio = null;
  let polite = false; // 后加入者为 polite，处理信令冲突
  let makingOffer = false;
  let muted = false;

  const $ = (id) => document.getElementById(id);
  const statusEl = () => $('voice-status');

  function setStatus(text, on) {
    const el = statusEl();
    if (el) { el.textContent = text; el.classList.toggle('on', !!on); }
  }

  function ensurePC() {
    if (pc) return pc;
    pc = new RTCPeerConnection({
      iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
    });
    pc.onicecandidate = (e) => e.candidate && socket.emit('rtc:signal', { candidate: e.candidate });
    pc.ontrack = (e) => {
      if (!remoteAudio) {
        remoteAudio = new Audio();
        remoteAudio.autoplay = true;
      }
      remoteAudio.srcObject = e.streams[0];
      remoteAudio.play().catch(() => {});
      $('pvol-row').style.display = 'flex';
      setStatus('语音已接通，聊起来吧', true);
    };
    pc.onnegotiationneeded = async () => {
      try {
        makingOffer = true;
        await pc.setLocalDescription();
        socket.emit('rtc:signal', { desc: pc.localDescription });
      } finally {
        makingOffer = false;
      }
    };
    pc.onconnectionstatechange = () => {
      if (!pc) return;
      if (pc.connectionState === 'connected') setStatus('语音已接通，聊起来吧', true);
      if (['disconnected', 'failed', 'closed'].includes(pc.connectionState))
        setStatus('语音连接断开了，可以重新拨打');
    };
    return pc;
  }

  async function getMic() {
    if (localStream) return localStream;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前环境无法使用麦克风：请通过 localhost 或 HTTPS 访问本站');
    }
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return localStream;
  }

  async function startCall() {
    try {
      setStatus('正在获取麦克风…');
      const stream = await getMic();
      const conn = ensurePC();
      for (const track of stream.getTracks()) {
        if (!conn.getSenders().some((s) => s.track === track)) conn.addTrack(track, stream);
      }
      setStatus('正在呼叫 TA…');
      $('btn-call').textContent = '挂断';
      $('btn-mic').style.display = '';
    } catch (e) {
      setStatus('' + (e.message || '无法获取麦克风，请检查浏览器权限'));
    }
  }

  function hangup(notify = true) {
    if (notify && socket) socket.emit('rtc:signal', { hangup: true });
    if (pc) { pc.close(); pc = null; }
    if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
    if (remoteAudio) { remoteAudio.srcObject = null; }
    muted = false;
    $('btn-call').textContent = '开始语音';
    $('btn-mic').style.display = 'none';
    $('btn-mic').textContent = '静音';
    $('pvol-row').style.display = 'none';
    setStatus('语音已结束');
  }

  function toggleMute() {
    if (!localStream) return;
    muted = !muted;
    localStream.getAudioTracks().forEach((t) => (t.enabled = !muted));
    $('btn-mic').textContent = muted ? '已静音' : '静音';
  }

  async function onSignal(data) {
    if (data.hangup) { hangup(false); setStatus('TA 挂断了语音'); return; }
    const conn = ensurePC();
    try {
      if (data.desc) {
        const offerCollision = data.desc.type === 'offer' && (makingOffer || conn.signalingState !== 'stable');
        if (offerCollision && !polite) return; // 不礼貌方忽略冲突的 offer
        await conn.setRemoteDescription(data.desc);
        if (data.desc.type === 'offer') {
          // 对方发起通话：自动接听（先拿麦克风）
          setStatus('TA 发起了语音，接通中…');
          try {
            const stream = await getMic();
            for (const track of stream.getTracks()) {
              if (!conn.getSenders().some((s) => s.track === track)) conn.addTrack(track, stream);
            }
            $('btn-call').textContent = '挂断';
            $('btn-mic').style.display = '';
          } catch (e) {
            setStatus('麦克风不可用，只能听到 TA 的声音');
          }
          await conn.setLocalDescription();
          socket.emit('rtc:signal', { desc: conn.localDescription });
        }
      } else if (data.candidate) {
        await conn.addIceCandidate(data.candidate).catch(() => {});
      }
    } catch (e) {
      console.warn('rtc signal error', e);
    }
  }

  function init(sock, isPolite) {
    socket = sock;
    polite = isPolite;
    socket.on('rtc:signal', onSignal);
    $('btn-call').onclick = () => (pc ? hangup() : startCall());
    $('btn-mic').onclick = toggleMute;
    $('pvol').oninput = (e) => { if (remoteAudio) remoteAudio.volume = +e.target.value; };
  }

  return { init, hangup };
})();
