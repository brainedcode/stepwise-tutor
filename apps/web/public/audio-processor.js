/**
 * AudioWorkletProcessor: audio-processor
 *
 * Runs off the main thread. Receives Float32 PCM frames at the browser's
 * native sample rate (typically 48 kHz), downsamples to 16 kHz using linear
 * interpolation, accumulates samples into chunks, and posts Int16 PCM to the
 * main thread for sending to Gemini Live.
 *
 * processorOptions:
 *   targetSampleRate {number} — desired output rate (default 16000)
 *   chunkSize        {number} — output samples per message (default 4096 ≈ 256 ms at 16 kHz)
 */
class AudioProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this._targetRate = opts.targetSampleRate || 16000;
    this._chunkSize  = opts.chunkSize        || 4096;

    // ratio: how many input samples map to 1 output sample
    // sampleRate is the AudioContext rate (global in AudioWorkletGlobalScope)
    this._ratio = sampleRate / this._targetRate;

    // fractional position in the input stream
    this._inputPos = 0;

    // accumulation buffer (Float32 at target rate)
    this._buf = new Float32Array(this._chunkSize);
    this._bufFill = 0;
  }

  /**
   * Called by the audio graph with 128-sample frames.
   * @param {Float32Array[][]} inputs  — inputs[0][0] is the mono channel
   */
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;

    const src = input[0]; // mono Float32, length 128

    // Walk through source samples, interpolating to target rate
    while (this._inputPos < src.length) {
      const i0 = Math.floor(this._inputPos);
      const i1 = Math.min(i0 + 1, src.length - 1);
      const frac = this._inputPos - i0;

      // Linear interpolation
      const sample = src[i0] + frac * (src[i1] - src[i0]);
      this._buf[this._bufFill++] = sample;

      if (this._bufFill >= this._chunkSize) {
        this._flush();
      }

      this._inputPos += this._ratio;
    }

    // Subtract the consumed source samples so _inputPos stays relative to next frame
    this._inputPos -= src.length;
    if (this._inputPos < 0) this._inputPos = 0;

    return true; // keep processor alive
  }

  _flush() {
    // Convert Float32 → Int16
    const int16 = new Int16Array(this._bufFill);
    for (let i = 0; i < this._bufFill; i++) {
      const s = Math.max(-1, Math.min(1, this._buf[i]));
      int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }

    // Transfer the underlying buffer to avoid copying
    this.port.postMessage({ type: 'chunk', buffer: int16.buffer }, [int16.buffer]);

    this._bufFill = 0;
  }
}

registerProcessor('audio-processor', AudioProcessor);
