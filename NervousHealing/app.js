/* Ω‑Stabilis Pilot
   Deterministic visual + audio driven by uploaded spreadsheet-derived parameters.
   No medical claims. Built for gentle regulation (user-controlled intensity).
*/

const DATA_URL = 'omega_stabilis_data.json';

// ---------- Utility ----------
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a,b,t) => a + (b-a)*t;
const easeInOutCos = (t) => 0.5 - 0.5*Math.cos(Math.PI*clamp(t,0,1));

// ---------- Canvas ----------
const canvas = document.getElementById('viz');
const ctx = canvas.getContext('2d', { alpha: false });

function resize(){
  const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  const w = Math.floor(canvas.clientWidth * dpr);
  const h = Math.floor(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h){
    canvas.width = w; canvas.height = h;
  }
}
window.addEventListener('resize', resize);

// ---------- Controls ----------
const presetSel = document.getElementById('preset');
const archetypeSel = document.getElementById('archetype');
const startBtn = document.getElementById('start');
const stopBtn = document.getElementById('stop');
const viewLogsBtn = document.getElementById('viewLogs');

// Modals
const modalPre  = document.getElementById('modalPre');
const modalPost = document.getElementById('modalPost');
const modalLogs = document.getElementById('modalLogs');

const preState = document.getElementById('preState');
const preBody  = document.getElementById('preBody');
const preRedFlag = document.getElementById('preRedFlag');
const preRedFlagMsg = document.getElementById('preRedFlagMsg');
const preCancel = document.getElementById('preCancel');
const preContinue = document.getElementById('preContinue');

const postState = document.getElementById('postState');
const postNotes = document.getElementById('postNotes');
const postDiscard = document.getElementById('postDiscard');
const postSave = document.getElementById('postSave');

const logsList = document.getElementById('logsList');
const logsClose = document.getElementById('logsClose');
const logsExport = document.getElementById('logsExport');
const comfort = document.getElementById('comfort');
const comfortLabel = document.getElementById('comfortLabel');
const volume = document.getElementById('volume');
const volumeLabel = document.getElementById('volumeLabel');
const motion = document.getElementById('motion');
const motionLabel = document.getElementById('motionLabel');
const showEdgesEl = document.getElementById('showEdges');
const groundingBtn = document.getElementById('grounding');
startBtn.disabled = true;
let advancedTouched = false;
let comfort01 = 0.40, comfortT = comfort01;
let volume01 = 0.40, volumeT = volume01;
let motion01 = 0.35, motionT = motion01;
let edgeAlpha = 1, edgeAlphaT = 1;
let showEdges = true;

// --- Control wiring (mobile-safe defaults) ---
function pctTo01(v){ return clamp(parseFloat(v)/100, 0, 1); }

function syncLabels(){
  comfortLabel.textContent = Math.round(comfortT*100);
  volumeLabel.textContent  = Math.round(volumeT*100);
  motionLabel.textContent  = Math.round(motionT*100);
}

comfort.value = Math.round(comfort01*100);
volume.value  = Math.round(volume01*100);
motion.value  = Math.round(motion01*100);
showEdgesEl.checked = showEdges;
syncLabels();

comfort.addEventListener('input', ()=>{
  setComfort(pctTo01(comfort.value));
  if (!advancedTouched){
    setVolume(comfortT);
    setMotion(Math.min(comfortT, 0.60)); // keep motion gentle by default
    volume.value = Math.round(volumeT*100);
    motion.value = Math.round(motionT*100);
  }
  syncLabels();
});

volume.addEventListener('input', ()=>{
  advancedTouched = true;
  setVolume(pctTo01(volume.value));
  syncLabels();
});

motion.addEventListener('input', ()=>{
  advancedTouched = true;
  setMotion(pctTo01(motion.value));
  syncLabels();
});

showEdgesEl.addEventListener('change', ()=>{
  setEdges(showEdgesEl.checked);
});

// ---------- Data ----------
let DATA = null;
let PRESET = null;
let ARCH = null;

// ---------- Audio (WebAudio graph) ----------
let audioCtx = null;
let carrierOsc = null;
let lfoOsc = null;
let lfoGain = null;
let ampGain = null;
let masterGain = null;
let sessionGain = null;
let noiseNode = null;
let running = false;

let currentSession = null;
let pendingStopReason = null;
let completionSent = false;

const LOG_KEY = 'omega_stabilis_logs_v1';

function loadLogs(){
  try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch { return []; }
}
function saveLogs(logs){
  localStorage.setItem(LOG_KEY, JSON.stringify(logs));
}
function addLog(entry){
  const logs = loadLogs();
  logs.unshift(entry);
  // cap to last 200 sessions
  if (logs.length > 200) logs.length = 200;
  saveLogs(logs);
}

function showModal(el, on){
  if (!el) return;
  el.classList.toggle('show', !!on);
  el.setAttribute('aria-hidden', on ? 'false' : 'true');
}

function fmtTime(ts){
  const d = new Date(ts);
  return d.toLocaleString();
}

function renderLogs(){
  const logs = loadLogs();
  if (!logs.length){
    logsList.innerHTML = '<div class="logItem">No sessions logged yet.</div>';
    return;
  }
  logsList.innerHTML = logs.map((x,i)=>{
    const dur = Math.round(x.durationSec||0);
    const pre = x.pre?.state ?? '';
    const post = x.post?.state ?? '';
    const reason = x.stopReason || '';
    return `<div class="logItem">
      <b>${fmtTime(x.tsStart)}</b><br/>
      Preset: ${x.preset} • Archetype: ${x.archetype}<br/>
      Duration: ${dur}s • Intensity: ${x.intensity}% • Stop: ${reason}<br/>
      State: ${pre} → ${post}${x.post?.notes ? `<br/>Notes: ${escapeHtml(x.post.notes)}` : ''}
    </div>`;
  }).join('');
}

function escapeHtml(s){
  return (s||'').toString().replace(/[&<>"']/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
// Session timing
const SESSION_T = 8*60; // 8 minutes
let t0 = 0;

// Phase schedule (seconds)
const PHASES = [
  { name: 'Arrival',    t1:  80 },
  { name: 'Coherence',  t1: 260 },
  { name: 'Embodiment', t1: 410 },
  { name: 'Release',    t1: 480 },
];

// Deterministic mapping from Ω‑Master D-values to engine parameters
function deriveParamsFromPreset(p){
  // D-values are in [0,1]. We map them conservatively.
  const D = (k) => clamp(p[k] ?? 0.5, 0, 1);

  // Visual parameters
  const rotBase = lerp(0.05, 0.55, 1 - D('D3'));       // symmetry -> slower rotation
  const jitter  = lerp(0.00, 0.03, D('D8'));           // anisotropy -> tiny drift
  const glow    = lerp(0.06, 0.18, D('D9'));           // coherence -> center glow

  // Audio parameters
  const carrierHz = lerp(48, 96, D('D11'));            // order -> slightly higher carrier (still low)
  const bedLevel  = lerp(0.00, 0.035, D('D5'));        // exposure -> a bit more air/noise
  const maxDepth  = lerp(0.18, 0.48, D('D12'));        // omega -> pulse depth range
  const calmBias  = lerp(0.0, 1.0, D('D6'));           // time depth -> slower pulses overall

  return { rotBase, jitter, glow, carrierHz, bedLevel, maxDepth, calmBias };
}

// Archetype mapping: chooses gentle “tempo + intent label” (no healing claims)
function deriveFromArchetype(a){
  const name = (a['Frequency Archetype'] || 'Alpha').toString();
  // Map archetypes to baseline pulse periods (seconds).
  const periodMap = {
    'Sub-Harmonic': 7.5,
    'Delta': 8.5,
    'Theta': 7.2,
    'Alpha': 6.2,
    'Beta': 5.6,
    'Gamma': 5.2,
    'Schumann': 6.8,
    'Solar': 6.0,
    'Lunar': 7.0,
    'Stellar': 6.5,
    'Quantum': 5.8,
    'Omega': 6.4
  };
  const baseP = periodMap[name] ?? 6.2;
  return { archetypeName: name, baseP };
}

function ensureAudio(){
  if (audioCtx) return;

  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  sessionGain = audioCtx.createGain();
  sessionGain.gain.value = 0.0;
  sessionGain.connect(audioCtx.destination);
  masterGain = audioCtx.createGain();
  masterGain.gain.value = 0.0;
  masterGain.connect(sessionGain);

  ampGain = audioCtx.createGain();
  ampGain.gain.value = 0.0;
  ampGain.connect(masterGain);

  // Carrier
  carrierOsc = audioCtx.createOscillator();
  carrierOsc.type = 'sine';
  carrierOsc.frequency.value = 55;
  carrierOsc.connect(ampGain);

  // LFO for pulse (sine), mapped into gain modulation
  lfoOsc = audioCtx.createOscillator();
  lfoOsc.type = 'sine';
  lfoOsc.frequency.value = 1/6.0; // will be set dynamically
  lfoGain = audioCtx.createGain();
  lfoGain.gain.value = 0.0; // depth

  // Bias gain so (1-d) + d*sin^2
  // We'll approximate sin^2 by: (sin + 1)/2 then squared via waveshaper.
  const shaper = audioCtx.createWaveShaper();
  const N = 2048;
  const curve = new Float32Array(N);
  for (let i=0;i<N;i++){
    const x = (i/(N-1))*2-1;       // -1..1
    const y = (x + 1)/2;           // 0..1
    curve[i] = y*y;                // 0..1
  }
  shaper.curve = curve;
  shaper.oversample = '2x';
  lfoOsc.connect(shaper);
  shaper.connect(lfoGain);
  lfoGain.connect(ampGain.gain);

  // Add floor so gain never hits 0
  const floor = audioCtx.createConstantSource();
  floor.offset.value = 0.65; // will be set dynamically (1-d)
  floor.connect(ampGain.gain);

  // Optional pink-ish noise (simple filtered white)
  const noiseBuf = audioCtx.createBuffer(1, audioCtx.sampleRate*2, audioCtx.sampleRate);
  const ch = noiseBuf.getChannelData(0);
  for (let i=0;i<ch.length;i++){ ch[i] = (Math.random()*2-1); }
  const noise = audioCtx.createBufferSource();
  noise.buffer = noiseBuf;
  noise.loop = true;
  const noiseFilter = audioCtx.createBiquadFilter();
  noiseFilter.type = 'lowpass';
  noiseFilter.frequency.value = 800;
  const noiseGain = audioCtx.createGain();
  noiseGain.gain.value = 0.0;
  noise.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(masterGain);

  noiseNode = { noise, noiseGain, floor };

  carrierOsc.start();
  lfoOsc.start();
  floor.start();
  noise.start();
}

// intensity affects safe volume + contrast
function setComfort(x){ comfortT = clamp(x,0,1); if(!running) comfort01 = comfortT; }
function setVolume(x){ volumeT  = clamp(x,0,1); if(!running) volume01  = volumeT; }
function setMotion(x){ motionT  = clamp(x,0,1); if(!running) motion01  = motionT; }
function setEdges(x){
  edgeAlphaT = x ? 1 : 0;
  if(!running){ showEdges = !!x; edgeAlpha = edgeAlphaT; }
}

function applyGroundingMode(){
  // 188-safe one-tap: reduce sensory variance without stopping the session
  // Targets: edges OFF, low motion, slightly lower contrast/depth, conservative volume cap.
  setEdges(false);
  showEdgesEl.checked = false;

  // Keep user agency: only reduce if above grounding targets (never force higher intensity)
  const tgtComfort = 0.32; // gentle contrast + softer modulation
  const tgtVolume  = 0.30; // conservative loudness cap
  const tgtMotion  = 0.18; // very low rotation/motion

  if (comfortT > tgtComfort) { setComfort(tgtComfort); comfort.value = Math.round(tgtComfort*100); }
  if (volumeT  > tgtVolume)  { setVolume(tgtVolume);  volume.value  = Math.round(tgtVolume*100); }
  if (motionT  > tgtMotion)  { setMotion(tgtMotion);  motion.value  = Math.round(tgtMotion*100); }

  // If user was already lower, keep it (do not increase).
  syncLabels();
}

// Compute phase-dependent pulse period + depth
function phaseParams(sec, baseP, calmBias, maxDepth){
  // Build a smooth period curve across phases (Arrival -> Release)
  // Base curve from spec: 5s -> 6s -> 7.5s, but adjusted by archetype + calmBias
  const pArrival = lerp(5.0, baseP, 0.65);
  const pCoher   = lerp(6.0, baseP, 0.40);
  const pEmbod   = lerp(7.5, baseP, 0.25);
  const pRelease = lerp(7.5, baseP, 0.20);

  // calmBias pushes periods longer overall
  const calmScale = lerp(0.92, 1.18, calmBias);

  let P=6.2, d=0.25;
  if (sec < PHASES[0].t1){
    const t = sec/PHASES[0].t1;
    P = lerp(pArrival, pCoher, t) * calmScale;
    d = lerp(0.20, 0.35, t) * (0.7 + 0.6*maxDepth);
  } else if (sec < PHASES[1].t1){
    const t = (sec-PHASES[0].t1)/(PHASES[1].t1-PHASES[0].t1);
    P = lerp(pCoher, pEmbod, t) * calmScale;
    d = lerp(0.35, 0.45, t) * (0.7 + 0.6*maxDepth);
  } else if (sec < PHASES[2].t1){
    const t = (sec-PHASES[1].t1)/(PHASES[2].t1-PHASES[1].t1);
    P = lerp(pEmbod, pRelease, t) * calmScale;
    d = lerp(0.45, 0.15, t) * (0.7 + 0.6*maxDepth);
  } else {
    P = pRelease * calmScale;
    d = 0.15 * (0.7 + 0.6*maxDepth);
  }
  d = clamp(d, 0.10, 0.50);
  return { P, d };
}

function updateAudio(nowSec){
  if (!running) return;
  const presetParams = deriveParamsFromPreset(PRESET);
  const archParams = deriveFromArchetype(ARCH);

  // Master envelope (raised cosine fade)
  const t = nowSec;
  const tin = 25, tout = 35;
  let Em = 1.0;
  if (t < tin) Em = easeInOutCos(t/tin);
  else if (t > SESSION_T - tout) Em = easeInOutCos((SESSION_T - t)/tout);

  // Phase pulse params
  const { P, d } = phaseParams(t, archParams.baseP, presetParams.calmBias, presetParams.maxDepth);

  // Small drift
  const drift = 1 + 0.02*Math.sin(2*Math.PI*t/60);
  const lfoHz = (1 / (P*drift));

  // Apply
  carrierOsc.frequency.setTargetAtTime(presetParams.carrierHz, audioCtx.currentTime, 0.08);
  lfoOsc.frequency.setTargetAtTime(lfoHz, audioCtx.currentTime, 0.10);

  // Depth and floor define (1-d) + d*sin^2(...)
  const safeDepth = d * lerp(0.55, 0.95, comfort01);
  noiseNode.floor.offset.setTargetAtTime(1 - safeDepth, audioCtx.currentTime, 0.10);
  lfoGain.gain.setTargetAtTime(safeDepth, audioCtx.currentTime, 0.10);

  // Loudness cap by intensity (conservative)
  const loud = 0.10 * volume01;
  masterGain.gain.setTargetAtTime(Em * loud, audioCtx.currentTime, 0.12);

  // Noise bed
  noiseNode.noiseGain.gain.setTargetAtTime(presetParams.bedLevel * lerp(0.0, 1.0, volume01), audioCtx.currentTime, 0.20);
}

// ---------- Visual: deterministic 12×12×12 lattice projection ----------
let points = [];
let edges = [];
function buildPoints(){
  // Create 12^3 = 1728 points in a cube centered at origin.
  points = [];
  for (let x=0;x<12;x++){
    for (let y=0;y<12;y++){
      for (let z=0;z<12;z++){
        points.push({ x:(x-5.5)/5.5, y:(y-5.5)/5.5, z:(z-5.5)/5.5 });
      }
    }
  }

  // Build explicit edge connections for a true 3D lattice graph:
  // connect neighbors that differ by +1 along exactly one axis.
  edges = [];
  const idx = (x,y,z)=> (x*144 + y*12 + z);
  for (let x=0;x<12;x++){
    for (let y=0;y<12;y++){
      for (let z=0;z<12;z++){
        const i = idx(x,y,z);
        if (x<11) edges.push([i, idx(x+1,y,z)]);
        if (y<11) edges.push([i, idx(x,y+1,z)]);
        if (z<11) edges.push([i, idx(x,y,z+1)]);
      }
    }
  }
}

function rotate3(p, ax, ay, az){
  let {x,y,z} = p;
  // X
  let cy = Math.cos(ax), sy = Math.sin(ax);
  let y1 = y*cy - z*sy;
  let z1 = y*sy + z*cy;
  y = y1; z = z1;
  // Y
  let cx = Math.cos(ay), sx = Math.sin(ay);
  let x2 = x*cx + z*sx;
  let z2 = -x*sx + z*cx;
  x = x2; z = z2;
  // Z
  let cz = Math.cos(az), sz = Math.sin(az);
  let x3 = x*cz - y*sz;
  let y3 = x*sz + y*cz;
  return {x:x3,y:y3,z:z};
}

function draw(nowSec){
  if (running) nowSec = audioCtx.currentTime - t0;
  resize();
  const w = canvas.width, h = canvas.height;
  const cx = w/2, cy = h/2;
  ctx.fillStyle = '#050712';
  ctx.fillRect(0,0,w,h);

  if (!DATA || !PRESET || !ARCH){
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.font = `${Math.floor(Math.min(w,h)/18)}px system-ui`;
    ctx.textAlign = 'center';
    ctx.fillText('Loading Ω‑Stabilis…', cx, cy);
    requestAnimationFrame(()=>draw(0));
    return;
  }

  const pParams = deriveParamsFromPreset(PRESET);
  const archParams = deriveFromArchetype(ARCH);

  // Smoothly approach targets (prevents abrupt shifts during a session)
  comfort01 = lerp(comfort01, comfortT, 0.08);
  volume01  = lerp(volume01,  volumeT,  0.08);
  motion01  = lerp(motion01,  motionT,  0.08);
  edgeAlpha = lerp(edgeAlpha, edgeAlphaT, 0.10);
  showEdges = edgeAlpha > 0.01;
  updateAudio(nowSec);

  // Pulse phase from audio-like timing (even if audio not started yet)
  const { P, d } = phaseParams(nowSec, archParams.baseP, pParams.calmBias, pParams.maxDepth);
  const drift = 1 + 0.02*Math.sin(2*Math.PI*nowSec/60);
  const phi = (nowSec / (P*drift)) % 1;
  const pulse = Math.sin(Math.PI*phi)**2; // 0..1

  // Center glow
  const glow = pParams.glow * lerp(0.7, 1.25, comfort01) * (0.6 + 0.4*pulse);

  // Rotation (symmetry slows it)
  const motionScale = lerp(0.25, 1.0, motion01);
  const ax = nowSec * ((pParams.rotBase*0.9 + pParams.jitter*Math.sin(nowSec*0.7)) * motionScale);
  const ay = nowSec * ((pParams.rotBase*0.7 + pParams.jitter*Math.cos(nowSec*0.6)) * motionScale);
  const az = nowSec * ((pParams.rotBase*0.5) * motionScale);

  // Projection params
  const scale = 0.40*Math.min(w,h);
  const depth = 2.2;

  // Contrast
  const contrast = lerp(0.30, 0.75, comfort01);

  // Project points (keep raw order for edge drawing, also make a z-sorted copy for point rendering)
  const projRaw = new Array(points.length);
  for (let i=0;i<points.length;i++){
    const r = rotate3(points[i], ax, ay, az);
    const z = r.z + depth;
    const px = cx + (r.x / z) * scale;
    const py = cy + (r.y / z) * scale;
    projRaw[i] = { px, py, z, r };
  }
  const projected = projRaw.slice().sort((a,b)=>b.z-a.z);

  // Optional: draw explicit lattice edges (true neighbor connections)
  if (edgeAlpha > 0.01){
    const edgeAlphaBase = clamp(0.045 * contrast * lerp(0.45, 1.0, motion01), 0.008, 0.085) * edgeAlpha;
    ctx.lineWidth = Math.max(1, 0.0022*Math.min(w,h));
    for (let e=0;e<edges.length;e++){
      const a = projRaw[edges[e][0]];
      const b = projRaw[edges[e][1]];

      // Average depth for fade (farther = dimmer)
      const zAvg = (a.z + b.z) * 0.5;
      const depthFade = clamp(1.0 / (0.55 + 0.35*zAvg), 0.15, 1.0);

      // Hue from average position (deterministic)
      const v = ((a.r.x + b.r.x) + (a.r.y + b.r.y) + (a.r.z + b.r.z) + 6) / 12; // 0..1
      const hue = lerp(200, 50, v);
      const lum = lerp(28, 55, contrast) * (0.90 + 0.10*pulse);
      const alpha = clamp(edgeAlphaBase * depthFade, 0.006, 0.10);

      ctx.strokeStyle = `hsla(${hue}, 85%, ${lum}%, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(a.px, a.py);
      ctx.lineTo(b.px, b.py);
      ctx.stroke();
    }
  }

for (const p of projected){
    const v = (p.r.x + p.r.y + p.r.z + 3)/6; // 0..1
    // Use HSL without “mystic meaning” (pure visualization)
    const hue = lerp(200, 50, v);            // blue -> gold
    const sat = 85;
    const lum = lerp(35, 65, contrast) * (0.85 + 0.15*pulse);

    const radius = lerp(1.2, 2.8, (1/p.z)) * (0.75 + 0.35*contrast);
    const alpha = clamp(lerp(0.06, 0.18, 1/p.z) * contrast, 0.03, 0.22);

    ctx.fillStyle = `hsla(${hue}, ${sat}%, ${lum}%, ${alpha})`;
    ctx.beginPath();
    ctx.arc(p.px, p.py, radius, 0, Math.PI*2);
    ctx.fill();
  }

  // Draw center anchor (never flickers)
  const r0 = Math.max(3, 0.012*Math.min(w,h));
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r0*12);
  grad.addColorStop(0, `rgba(255,255,255,${0.22 + glow})`);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r0*12, 0, Math.PI*2);
  ctx.fill();

  // Simple status text
  ctx.fillStyle = 'rgba(255,255,255,.70)';
  ctx.font = `${Math.floor(Math.min(w,h)/45)}px system-ui`;
  ctx.textAlign = 'left';
  ctx.fillText(`Preset: ${PRESET.name} • Archetype: ${archParams.archetypeName}`, 14, 22);

  // Session progress indicator if running
  if (running){
    const t = clamp(nowSec, 0, SESSION_T);
    const barW = Math.min(w-28, 520);
    const barX = 14, barY = 34;
    ctx.fillStyle = 'rgba(255,255,255,.10)';
    ctx.fillRect(barX, barY, barW, 4);
    ctx.fillStyle = 'rgba(59,130,246,.75)';
    ctx.fillRect(barX, barY, barW*(t/SESSION_T), 4);
  }

  // Auto-complete at end of 8-minute reset
  if (running && !completionSent && nowSec >= SESSION_T){
    completionSent = true;
    requestStop('completed');
  }

requestAnimationFrame(()=>draw(running ? (audioCtx ? (audioCtx.currentTime - t0) : nowSec+0.016) : nowSec+0.016));
}

// ---------- Start/Stop ----------

function openPre(){
  // Reset modal fields
  preRedFlag.checked = false;
  preRedFlagMsg.style.display = 'none';
  postNotes.value = '';
  completionSent = false;
  showModal(modalPre,true);
}

async function startSession(pre){
  if (!DATA) return;
  PRESET = DATA.omega_master.find(x=>x.name===presetSel.value) || DATA.omega_master[0];
  ARCH = DATA.frequency_archetypes.find(x=>x['Frequency Archetype']===archetypeSel.value) || DATA.frequency_archetypes[0];

  ensureAudio();
  await audioCtx.resume();
  t0 = audioCtx.currentTime;
  masterGain.gain.cancelScheduledValues(t0);
  masterGain.gain.setValueAtTime(0, t0);
  sessionGain.gain.cancelScheduledValues(t0);
  sessionGain.gain.setValueAtTime(1, t0);
  sessionGain.gain.setValueAtTime(1, t0 + SESSION_T - 35);
  sessionGain.gain.linearRampToValueAtTime(0, t0 + SESSION_T);

  // Create session record (1728D stays internal)
  currentSession = {
    tsStart: Date.now(),
    preset: PRESET.name,
    archetype: (ARCH['Frequency Archetype']||'').toString(),
    intensity: Math.round(comfortT*100),
    pre: pre,
    stopReason: 'running',
    durationSec: 0
  };

  setRunning(true);
  pendingStopReason = null;
  completionSent = false;
}

function requestStop(reason){
  if (!running) {
    // still allow post modal if we have a session that never started fully
    return;
  }
  pendingStopReason = reason || 'user_stop';
  stopAndPrompt();
}

function stopAndPrompt(){
  if (!running) return;
  const endTs = Date.now();
  // Smooth fade out
  if (audioCtx && masterGain){
    masterGain.gain.setTargetAtTime(0.0, audioCtx.currentTime, 0.12);
  }
  setRunning(false);

  if (currentSession){
    currentSession.tsEnd = endTs;
    currentSession.stopReason = pendingStopReason || 'user_stop';
    // duration based on audio clock if available
    const dur = audioCtx ? Math.max(0, audioCtx.currentTime - t0) : 0;
    currentSession.durationSec = Math.round(dur);
  }

  // default post value mirrors pre (makes it quick)
  postState.value = String(currentSession?.pre?.state ?? 3);
  showModal(modalPost,true);
}


function setRunning(on){
  running = on;
  startBtn.disabled = on;
  stopBtn.disabled = !on;
  presetSel.disabled = on;
  archetypeSel.disabled = on;
}

async function start(){
  openPre();
}


function stop(){
  requestStop('user_stop');
}


startBtn.addEventListener('click', ()=>openPre());
stopBtn.addEventListener('click', ()=>requestStop('user_stop'));
viewLogsBtn.addEventListener('click', ()=>{ renderLogs(); showModal(modalLogs,true); });
presetSel.addEventListener('change', ()=>{
  PRESET = DATA.omega_master.find(p=>p.name===presetSel.value);
});
archetypeSel.addEventListener('change', ()=>{
  ARCH = DATA.frequency_archetypes.find(a=>a['Frequency Archetype']===archetypeSel.value);
});

groundingBtn.addEventListener('click', ()=>{
  applyGroundingMode();
});

preRedFlag.addEventListener('change', ()=>{
  preRedFlagMsg.style.display = preRedFlag.checked ? 'block' : 'none';
});

preCancel.addEventListener('click', ()=>{ showModal(modalPre,false); });
preContinue.addEventListener('click', async ()=>{
  if (preRedFlag.checked){
    preRedFlagMsg.style.display = 'block';
    return;
  }
  const pre = { state: Number(preState.value), body: Number(preBody.value) };
  preContinue.disabled = true;
  try {
    await startSession(pre);
    showModal(modalPre,false);
  } catch (err) {
    console.error(err);
    alert('Unable to start audio. Check your browser audio settings and try again.');
  } finally {
    preContinue.disabled = false;
  }
});

postDiscard.addEventListener('click', ()=>{
  showModal(modalPost,false);
  currentSession = null;
});

postSave.addEventListener('click', ()=>{
  if (!currentSession) { showModal(modalPost,false); return; }
  currentSession.post = { state: Number(postState.value), notes: postNotes.value || '' };
  addLog(currentSession);
  showModal(modalPost,false);
  currentSession = null;
});

logsClose.addEventListener('click', ()=>showModal(modalLogs,false));
logsExport.addEventListener('click', ()=>{
  const blob = new Blob([JSON.stringify(loadLogs(), null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'omega_stabilis_session_log.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url), 1000);
});

// ---------- Boot ----------
async function boot(){
  buildPoints();
  const resp = await fetch(DATA_URL);
  if (!resp.ok) throw new Error(`Data request failed: ${resp.status}`);
  DATA = await resp.json();

  // Populate selects
  for (const p of DATA.omega_master){
    const opt = document.createElement('option');
    opt.value = p.name;
    opt.textContent = `${p.name} (${p.domain}/${p.family})`;
    presetSel.appendChild(opt);
  }
  presetSel.value = DATA.omega_master[0].name;

  for (const a of DATA.frequency_archetypes){
    const name = (a['Frequency Archetype'] || '').toString();
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    archetypeSel.appendChild(opt);
  }
  archetypeSel.value = 'Alpha';
  PRESET = DATA.omega_master[0];
  ARCH = DATA.frequency_archetypes.find(a=>a['Frequency Archetype']===archetypeSel.value) || DATA.frequency_archetypes[0];
  startBtn.disabled = false;

  // Start render loop
  resize();
  draw(0);
}
boot().catch(err=>{
  console.error(err);
  alert('Failed to load data. If you opened this as a file, you may need to run a local web server. See README.');
});