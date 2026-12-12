// AudioWorklet that forwards raw mono PCM blocks to the main thread.
// Runs on the audio rendering thread, so recording never drops frames when the UI is busy.
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(4096);
    this.length = 0;
    this.active = true;
    this.port.onmessage = (e) => {
      if (e.data === 'flush') {
        this.flush();
        this.port.postMessage({ type: 'flushed' });
      } else if (e.data === 'stop') {
        this.active = false;
      }
    };
  }

  flush() {
    if (this.length > 0) {
      this.port.postMessage({ type: 'pcm', data: this.buffer.slice(0, this.length) });
      this.length = 0;
    }
  }

  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0) {
      const ch = input[0];
      for (let i = 0; i < ch.length; i++) {
        this.buffer[this.length++] = ch[i];
        if (this.length === this.buffer.length) this.flush();
      }
    }
    return this.active;
  }
}

registerProcessor('notalexa-recorder', RecorderProcessor);
