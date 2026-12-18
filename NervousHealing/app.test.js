const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'omega_stabilis_data.json'), 'utf8'));

function createApp({ audioFails = false, dataFails = false } = {}){
  const elements = {};
  const storage = {};
  const alerts = [];
  let frame;
  const drawContext = new Proxy({}, {
    get(target, key){
      return target[key] || (key === 'createRadialGradient' ? () => ({ addColorStop(){} }) : () => {});
    }
  });
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)){
    const listeners = {};
    const classes = new Set();
    elements[id] = {
      value: '', checked: false, disabled: false, style: {}, clientWidth: 800, clientHeight: 600,
      classList: { toggle(name, on){ if (on) classes.add(name); else classes.delete(name); }, contains(name){ return classes.has(name); } },
      setAttribute(){},
      getContext(){ return drawContext; },
      appendChild(){},
      addEventListener(name, fn){ listeners[name] = fn; },
      async fire(name){ return listeners[name](); }
    };
  }
  elements.preState.value = '3';
  elements.preBody.value = '0';
  elements.postState.value = '3';

  class Param {
    constructor(){ this.value = 0; this.events = []; }
    setTargetAtTime(...args){ this.events.push(['target', ...args]); this.value = args[0]; }
    setValueAtTime(...args){ this.events.push(['set', ...args]); this.value = args[0]; }
    linearRampToValueAtTime(...args){ this.events.push(['ramp', ...args]); }
    cancelScheduledValues(...args){ this.events.push(['cancel', ...args]); }
  }
  class AudioNode {
    constructor(){ this.gain = new Param(); this.frequency = new Param(); this.offset = new Param(); this.connections = []; }
    connect(node){ this.connections.push(node); }
    start(){}
  }
  class AudioContext {
    constructor(){ this.currentTime = 0; this.sampleRate = 8; this.destination = {}; this.nodes = []; }
    node(kind){ const node = new AudioNode(); node.kind = kind; this.nodes.push(node); return node; }
    createGain(){ return this.node('gain'); }
    createOscillator(){ return this.node('oscillator'); }
    createWaveShaper(){ return this.node('shaper'); }
    createConstantSource(){ return this.node('constant'); }
    createBuffer(){ return { getChannelData: () => new Float32Array(16) }; }
    createBufferSource(){ return this.node('buffer'); }
    createBiquadFilter(){ return this.node('filter'); }
    async resume(){ if (audioFails) throw new Error('audio unavailable'); }
  }
  const context = vm.createContext({
    window: { devicePixelRatio: 1, addEventListener(){}, AudioContext },
    document: { getElementById: id => elements[id], createElement: () => ({ click(){} }) },
    localStorage: { getItem: key => storage[key] ?? null, setItem: (key, value) => { storage[key] = value; } },
    fetch: async url => { assert.equal(url, 'omega_stabilis_data.json'); return { ok: !dataFails, status: 404, json: async () => data }; },
    requestAnimationFrame: fn => { frame = fn; },
    alert: message => alerts.push(message),
    console: { error(){} },
    Blob, URL, setTimeout
  });
  vm.runInContext(source, context);
  return {
    elements, storage, alerts,
    eval: expression => vm.runInContext(expression, context),
    frame: () => frame()
  };
}

async function ready(options){
  const app = createApp(options);
  await new Promise(resolve => setImmediate(resolve));
  return app;
}

test('boot, check-in, audio, controls, stop and local log', async () => {
  const app = await ready();
  const e = app.elements;
  assert.equal(e.start.disabled, false);
  assert.equal(app.eval('points.length'), 1728);
  assert.equal(app.eval('ARCH["Frequency Archetype"]'), 'Alpha');
  e.archetype.value = 'Theta';
  await e.archetype.fire('change');
  await e.start.fire('click');
  e.preRedFlag.checked = true;
  await e.preContinue.fire('click');
  assert.equal(app.eval('running'), false);
  assert.equal(e.preRedFlagMsg.style.display, 'block');
  e.preRedFlag.checked = false;
  await e.preContinue.fire('click');
  assert.equal(app.eval('running'), true);
  assert.equal(app.eval('currentSession.archetype'), 'Theta');
  assert.equal(app.eval('currentSession.intensity'), 40);
  assert.equal(app.eval('lfoGain.connections.includes(ampGain.gain)'), true);
  assert.equal(app.eval('sessionGain.gain.events.some(e => e[0] === "ramp" && e[1] === 0 && e[2] === 480)'), true);

  e.comfort.value = '80';
  await e.comfort.fire('input');
  assert.equal(e.volume.value, 80);
  assert.equal(e.motion.value, 60);
  assert.equal(e.comfortLabel.textContent, 80);
  e.showEdges.checked = false;
  await e.showEdges.fire('change');
  assert.equal(app.eval('edgeAlphaT'), 0);
  await e.grounding.fire('click');
  assert.equal(e.comfort.value, 32);
  assert.equal(e.volume.value, 30);
  assert.equal(e.motion.value, 18);
  app.eval('audioCtx.currentTime = 30');
  app.frame();
  assert.ok(app.eval('masterGain.gain.value') > 0);
  await e.stop.fire('click');
  assert.equal(app.eval('running'), false);
  assert.equal(e.modalPost.classList.contains('show'), true);
  e.postNotes.value = 'A note';
  await e.postSave.fire('click');
  const [log] = JSON.parse(app.storage.omega_stabilis_logs_v1);
  assert.equal(log.stopReason, 'user_stop');
  assert.equal(log.durationSec, 30);
  assert.equal(log.post.notes, 'A note');
  await e.start.fire('click');
  await e.preContinue.fire('click');
  assert.equal(app.eval('t0'), 30);
  assert.equal(app.eval('running'), true);
});

test('zero volume mutes and session completes on the audio clock', async () => {
  const app = await ready();
  const e = app.elements;
  e.volume.value = '0';
  await e.volume.fire('input');
  await e.start.fire('click');
  await e.preContinue.fire('click');
  app.eval('audioCtx.currentTime = 30');
  app.frame();
  assert.equal(app.eval('masterGain.gain.value'), 0);
  app.eval('audioCtx.currentTime = 480');
  app.frame();
  assert.equal(app.eval('running'), false);
  assert.equal(app.eval('currentSession.stopReason'), 'completed');
  assert.equal(e.modalPost.classList.contains('show'), true);
});

test('audio startup failure stays in check-in and reports the failure', async () => {
  const app = await ready({ audioFails: true });
  const e = app.elements;
  await e.start.fire('click');
  await e.preContinue.fire('click');
  assert.equal(app.eval('running'), false);
  assert.equal(e.modalPre.classList.contains('show'), true);
  assert.equal(e.preContinue.disabled, false);
  assert.equal(app.alerts.length, 1);
});

test('data load failure leaves starting disabled and reports the failure', async () => {
  const app = await ready({ dataFails: true });
  assert.equal(app.elements.start.disabled, true);
  assert.equal(app.alerts.length, 1);
});
