// Son de fin de réponse (Réglages › Conversations) : carillon généré, ou son importé depuis le PC.
// Le son importé arrive en octets par le processus principal et se décode ici, sans accès au disque.
import type { ConversationSettings } from '../../../shared/types';

let context: AudioContext | null = null;
let cached: { name: string; buffer: AudioBuffer } | null = null;

const audio = () => (context ??= new AudioContext());

/** Deux notes douces, sans fichier. */
function playChime(): void {
  const ctx = audio();
  const start = ctx.currentTime;
  [880, 1318.5].forEach((frequency, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    const t = start + i * 0.14;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.18, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.65);
  });
}

async function playCustom(): Promise<void> {
  const sound = await window.nucleus.sound.get();
  if (!sound) return;
  const ctx = audio();
  if (cached?.name !== sound.name) {
    const bytes = sound.data;
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    cached = { name: sound.name, buffer: await ctx.decodeAudioData(copy) };
  }
  const source = ctx.createBufferSource();
  source.buffer = cached.buffer;
  source.connect(ctx.destination);
  source.start();
}

/** Joue le son choisi ; une erreur (fichier illisible…) est sans conséquence. */
export async function playReplySound(kind: ConversationSettings['sound']): Promise<void> {
  try {
    if (kind === 'chime') playChime();
    else if (kind === 'custom') await playCustom();
  } catch (error) {
    console.warn('Son de fin de réponse impossible à jouer', error);
  }
}

/** Le son importé a changé : il sera relu au prochain passage. */
export function forgetImportedSound(): void {
  cached = null;
}
