/**
 * Lightweight Web Audio celebratory chime played once when an order
 * transitions live into DELIVERED status (zero external asset delay).
 */
const chimedOrders = new Set<string>();

export function playDeliveredChime(orderId: string) {
  if (typeof window === "undefined" || chimedOrders.has(orderId)) return;
  chimedOrders.add(orderId);

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    // Warm ascending C-major-octave chime (Swiggy/Zomato-style arrival bell)
    const notes = [
      { freq: 523.25, delay: 0, dur: 0.42, gain: 0.14 }, // C5
      { freq: 659.25, delay: 0.1, dur: 0.44, gain: 0.14 }, // E5
      { freq: 783.99, delay: 0.2, dur: 0.48, gain: 0.16 }, // G5
      { freq: 1046.5, delay: 0.32, dur: 0.85, gain: 0.18 }, // C6
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const env = ctx.createGain();
      const harmGain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, now + note.delay);
      harmonic.type = "triangle";
      harmonic.frequency.setValueAtTime(note.freq * 2, now + note.delay);

      harmGain.gain.setValueAtTime(0.22, now + note.delay);
      env.gain.setValueAtTime(0.0001, now + note.delay);
      env.gain.exponentialRampToValueAtTime(note.gain, now + note.delay + 0.018);
      env.gain.exponentialRampToValueAtTime(0.0001, now + note.delay + note.dur);

      osc.connect(env);
      harmonic.connect(harmGain);
      harmGain.connect(env);
      env.connect(ctx.destination);

      osc.start(now + note.delay);
      harmonic.start(now + note.delay);
      osc.stop(now + note.delay + note.dur + 0.05);
      harmonic.stop(now + note.delay + note.dur + 0.05);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1800);
  } catch {
    // Browser blocked Web Audio before gesture — fail silently
  }
}
