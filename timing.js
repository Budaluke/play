// Works out the delays of a setup from plucks played along with a steady beat,
// once by ear and once by eye. No browser code, so it can be tested.
//
// By ear, a pluck arrives late by the sound's way out plus the bass's way in.
// By eye, it is late by the screen's delay plus the same way in. The way in
// cancels out, so the difference is how far the picture has to be held back
// to match what is heard.

export const BEAT = 0.75;        // Seconds between beats: 80 BPM.
export const WARM_UP = 4;        // Beats to find the pulse, not measured.
export const BEATS = 16;
const ENOUGH = 8;                // Plucks needed, out of the 12 measured.
const STEADY = 0.045;            // Typical wander allowed, in seconds.

export const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];

// plucks: seconds from the first beat. Returns { delay } or { problem }.
export function measure(plucks) {
  const late = [];
  for (let beat = WARM_UP; beat < BEATS; beat++) {
    // More room after the beat than before, because delays only add.
    const near = plucks.map((at) => at - beat * BEAT).filter((off) => off > -0.2 && off < 0.45);
    if (near.length) late.push(near.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a)));
  }
  if (late.length < ENOUGH) return { problem: `Only ${late.length} of ${BEATS - WARM_UP} plucks came through. Check the input level.` };
  const delay = middle(late);
  if (middle(late.map((off) => Math.abs(off - delay))) > STEADY) return { problem: 'The plucks were too spread out to measure.' };
  return { delay };
}

// Combines the two measurements into the settings the game uses, in seconds.
// scoring: how late a pluck arrives when it sounded on time.
// picture: how far to hold the picture back.
export const settingsFrom = (byEar, byEye) => ({
  scoring: byEar,
  picture: Math.min(0.4, Math.max(-0.1, byEar - byEye)),
});
