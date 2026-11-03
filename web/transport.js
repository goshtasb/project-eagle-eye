// Transport: stream frames from the Node server over WebSocket; if no server is
// reachable (e.g. the page is hosted statically on GitHub Pages), run the exact same
// pipeline in the browser instead. Either way the UI sees identical frames.

const WS_TIMEOUT_MS = 1500;

function connectWs(onFrame) {
  return new Promise((resolve, reject) => {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    let ws;
    try { ws = new WebSocket(url); } catch (e) { reject(e); return; }
    const timer = setTimeout(() => { ws.close(); reject(new Error('timeout')); }, WS_TIMEOUT_MS);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve({ mode: 'SERVER', send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)), ws });
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('ws error')); };
    ws.onmessage = (e) => onFrame(JSON.parse(e.data));
  });
}

async function startLocal(onFrame) {
  const [{ Runtime }, { SimulationSource }] = await Promise.all([
    import('../core/runtime.mjs'), import('../core/sim/csi-synth.mjs')]);
  const runtime = new Runtime(new SimulationSource({ people: 2 }), onFrame);
  runtime.start();
  return { mode: 'IN-BROWSER', send: (m) => runtime.command(m) };
}

/** Connect, preferring the server. Falls back to in-browser simulation. */
export async function connect(onFrame, onModeChange) {
  if (location.protocol.startsWith('http')) {
    try {
      const t = await connectWs(onFrame);
      t.ws.onclose = async () => {
        const local = await startLocal(onFrame);
        Object.assign(t, local);
        onModeChange?.(t.mode);
      };
      return t;
    } catch { /* fall through */ }
  }
  return startLocal(onFrame);
}
