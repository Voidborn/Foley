// Hands the raw microphone signal to the app, untouched.
registerProcessor('rec', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(2048); this.i = 0; this.t = 0; }
  process([input]) {
    const d = input[0];
    if (d) { if (!this.i) this.t = currentTime; for (let k = 0; k < d.length; k++) { this.b[this.i++] = d[k]; if (this.i === 2048) { this.port.postMessage({ d: this.b, t: this.t }); this.i = 0; this.b = new Float32Array(2048); this.t = currentTime + (k + 1) / sampleRate; } } }
    return true;
  }
});
