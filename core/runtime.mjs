// Runtime: wires a packet source to the sensing pipeline and fans frames out.
// Used both by the Node server and by the browser's offline fallback, so the
// control semantics (start/stop/reset/people/speed/ghost) live in exactly one place.

import { SensingPipeline } from './pipeline.mjs';
import { LinkPipeline } from './link-pipeline.mjs';
import { SITE } from './site.mjs';

const EMIT_EVERY = 2; // packets per emitted frame → 10 fps to the UI

export class Runtime {
  /** @param source  object with start(onPacket), stop(), optional reset/setPeople/setSpeed/setGhost */
  constructor(source, onFrame) {
    this.source = source; this.onFrame = onFrame;
    // The site decides the algorithm: wideband imaging (demo) or link sensing (ESP32).
    this.pipeline = SITE.sensing === 'links' ? new LinkPipeline() : new SensingPipeline();
    this.count = 0; this.lastFrame = null;
    this.settings = { people: source.opts?.people ?? null, speed: source.opts?.speed ?? 1, ghost: !!source.opts?.ghost };
  }

  get running() { return !!this.source.running; }

  start() {
    if (this.running) return;
    this.source.start((pkt) => {
      const frame = this.pipeline.process(pkt);
      if (++this.count % EMIT_EVERY === 0 || frame.status === 'calibrating') this.emit(frame);
    });
  }

  stop() { this.source.stop(); if (this.lastFrame) this.emit(this.lastFrame); }

  // The cached frame is the exact message sent, so late-joining clients get the same shape.
  emit(frame) {
    this.lastFrame = { ...frame, type: 'frame', running: this.running, settings: { ...this.settings }, simulated: !!this.source.opts,
      site: { name: SITE.name, sensing: SITE.sensing } };
    this.onFrame(this.lastFrame);
  }

  /** Apply a control message from the UI. Unknown commands are ignored. */
  command(msg) {
    const s = this.source;
    switch (msg.cmd) {
      case 'start': this.start(); break;
      case 'stop': this.stop(); break;
      case 'reset': s.reset?.(); this.pipeline.recalibrate(); break;
      case 'recalibrate': this.pipeline.recalibrate(); break;
      case 'people': s.setPeople?.(msg.value); this.settings.people = s.opts?.people ?? null; break;
      case 'speed': s.setSpeed?.(msg.value); this.settings.speed = s.opts?.speed ?? 1; break;
      case 'ghost': s.setGhost?.(msg.value); this.settings.ghost = !!s.opts?.ghost; break;
      default: return;
    }
    if (this.lastFrame) this.emit(this.lastFrame);
  }
}

