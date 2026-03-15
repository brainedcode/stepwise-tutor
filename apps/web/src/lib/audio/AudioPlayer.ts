/** How long (seconds) after audio starts playing before the board update fires. */
const BOARD_SYNC_DELAY_S = 0.3;

interface BoardEntry {
  update: unknown;
  triggerAt: number; // AudioContext.currentTime when to fire
}

export class AudioPlayer {
  private ctx: AudioContext | null = null;
  private queue: Float32Array[] = [];
  private nextStartTime = 0;
  private sampleRate = 24000;

  // Board sync
  private boardQueue: BoardEntry[] = [];
  private onBoardUpdate: ((update: unknown) => void) | null = null;
  private rafId: number | null = null;

  constructor(sampleRate: number = 24000) {
    this.sampleRate = sampleRate;
  }

  init() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: this.sampleRate });
    }
  }

  /** Register callback that fires when a queued board update becomes due. */
  setBoardUpdateCallback(cb: (update: unknown) => void) {
    this.onBoardUpdate = cb;
  }

  /**
   * Enqueue a board update to be delivered ~300ms after the current
   * playback head, keeping it visually in sync with spoken audio.
   * If no audio is currently playing, fires immediately.
   */
  enqueueBoardUpdate(update: unknown) {
    if (!this.ctx) {
      // No audio context yet — fire immediately
      this.onBoardUpdate?.(update);
      return;
    }

    const now = this.ctx.currentTime;
    const isPlaying = this.nextStartTime > now;

    if (!isPlaying) {
      // Buffer underrun / no audio — fire right away
      this.onBoardUpdate?.(update);
      return;
    }

    const triggerAt = Math.max(now, this.nextStartTime) + BOARD_SYNC_DELAY_S;
    this.boardQueue.push({ update, triggerAt });
    this._scheduleFlush();
  }

  private _scheduleFlush() {
    if (this.rafId !== null) return; // already scheduled

    const tick = () => {
      this.rafId = null;
      if (!this.ctx || this.boardQueue.length === 0) return;

      const now = this.ctx.currentTime;
      while (this.boardQueue.length > 0 && this.boardQueue[0].triggerAt <= now) {
        const item = this.boardQueue.shift()!;
        this.onBoardUpdate?.(item.update);
      }

      if (this.boardQueue.length > 0) {
        // Check again on next frame
        this.rafId = requestAnimationFrame(tick);
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  addPcmData(base64: string, sampleRate?: number) {
    if (!this.ctx) return;
    if (sampleRate && this.sampleRate !== sampleRate) {
      this.sampleRate = sampleRate;
      this.ctx.close();
      this.ctx = new AudioContext({ sampleRate: this.sampleRate });
      this.nextStartTime = 0;
    }

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    // Convert 16-bit PCM to Float32
    const floats = new Float32Array(bytes.length / 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < floats.length; i++) {
      floats[i] = view.getInt16(i * 2, true) / 32768.0;
    }
    this.queue.push(floats);
    this.playNext();
  }

  private playNext() {
    if (!this.ctx || this.queue.length === 0) return;

    let startTime = Math.max(this.ctx.currentTime, this.nextStartTime);
    if (this.nextStartTime === 0) {
      startTime = this.ctx.currentTime + 0.05; // small buffer for initial playback
    }

    while (this.queue.length > 0) {
      const pcm = this.queue.shift()!;
      const buffer = this.ctx.createBuffer(1, pcm.length, this.sampleRate);
      buffer.getChannelData(0).set(pcm);

      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.ctx.destination);
      source.start(startTime);

      startTime += buffer.duration;
    }
    this.nextStartTime = startTime;
  }

  interrupt() {
    // Drain pending board updates immediately so UI stays consistent
    this.boardQueue.forEach(item => this.onBoardUpdate?.(item.update));
    this.boardQueue = [];

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.queue = [];
    this.nextStartTime = 0;
    if (this.ctx) {
      this.ctx.close();
      this.ctx = new AudioContext({ sampleRate: this.sampleRate });
      // A context created outside a user-gesture may start suspended on some browsers.
      // resume() is a no-op if already running, so this is always safe.
      void this.ctx.resume();
    }
  }
}
