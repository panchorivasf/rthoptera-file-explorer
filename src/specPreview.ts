// Development only (spec-preview.html): draws the audio bar with a synthetic sound — chirps
// rising 3–9 kHz every 0.5 s plus a 1 kHz tone — so layout and drawing can be checked in a
// browser without the desktop app.
import { createSpectrogram } from './spectrogram';

const sr = 48000;
const secs = 13.3;
const buf = new AudioBuffer({ length: Math.round(sr * secs), sampleRate: sr, numberOfChannels: 1 });
const ch = buf.getChannelData(0);
for (let i = 0; i < ch.length; i++) {
  const t = i / sr;
  const ph = t % 0.5;
  const chirp = ph < 0.08 ? Math.sin(2 * Math.PI * (3000 + 37500 * ph) * ph) * 0.5 : 0;
  ch[i] = chirp + 0.05 * Math.sin(2 * Math.PI * 1000 * t);
}
const $ = (id: string) => document.getElementById(id) as HTMLCanvasElement;
const spec = createSpectrogram($('spectrogram'), document.getElementById('spec-status'), $('waveform'), $('timeaxis'));
spec.setTimeOffset(0);
spec.setBuffer(buf);
spec.setViewDuration(buf.duration);
(window as any).__done = true;
