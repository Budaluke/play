// Decides what counts as a hit. No browser code, so it can be tested.
export class Judge {
  static PERFECT = 0.06;
  static NAMING = 0.40;      // A pluck can take this long to get its name.
  static LEARN_FROM = 9;     // Recent hits used to learn the delay.
  static STRAY = 0.06;       // How far learning may move from the starting delay.

  #recent = [];
  #start;

  // notes: [{ time, midi, string, role, ... }], times in seconds.
  // delay: how late plucks arrive on this setup, fine-tuned as you play.
  // window: seconds early or late that still count.
  constructor(notes, { delay = 0, window = 0.17 } = {}) {
    this.window = window;
    this.#start = delay;
    this.notes = notes.map((note) => ({ ...note, result: null }));
    this.delay = delay;
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
  }

  get multiplier() {
    return Math.min(4, 1 + Math.floor(this.streak / 8));
  }

  #nearest(time, matches) {
    let best = null;
    for (const note of this.notes) {
      if (note.result || !matches(note)) continue;
      const off = Math.abs(note.time - time);
      if (off <= this.window && (!best || off < Math.abs(best.time - time))) best = note;
    }
    return best;
  }

  // A note heard from the bass. Any place on the neck counts, because sound
  // does not say which string it came from. maybe: a second reading of the
  // same pluck, which counts if it is the note that is due.
  play(midi, at, maybe = null) {
    const time = at - this.delay;
    const hit = this.#nearest(time, (note) => note.midi === midi)
      ?? (maybe === null ? null : this.#nearest(time, (note) => note.midi === maybe));
    if (hit) {
      this.#learn(at - hit.time);
      return this.#award(hit, time - hit.time);
    }
    const expected = this.#nearest(time, () => true);
    if (expected) (expected.heard ??= []).push(midi);
    return { grade: 'wrong', expected };
  }

  // An early answer about a pluck. It can only help: a guess that fits the note
  // due now is a hit, and anything else waits for the careful answer.
  guess(midi, at) {
    const hit = this.#nearest(at - this.delay, () => true);
    return hit?.midi === midi ? this.play(midi, at) : null;
  }

  // The note due around now, if there is one.
  due(at) { return this.#nearest(at - this.delay, () => true); }

  // A key press, which picks a string rather than a pitch.
  strike(string, at) {
    const time = at - this.delay;
    const hit = this.#nearest(time, (note) => note.string === string);
    return hit ? this.#award(hit, time - hit.time) : { grade: 'wrong', expected: this.#nearest(time, () => true) };
  }

  #award(note, off) {
    const grade = Math.abs(off) <= Judge.PERFECT ? 'perfect' : off < 0 ? 'early' : 'late';
    this.streak++;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    this.score += (grade === 'perfect' ? 100 : 60) * this.multiplier;
    Object.assign(note, { result: grade, off });
    return { grade, note, off };
  }

  // The middle value of recent hits, so one sloppy note does not move it.
  #learn(raw) {
    this.#recent = [...this.#recent, raw].slice(-Judge.LEARN_FROM);
    if (this.#recent.length < 5) return;
    const middle = this.#recent.toSorted((a, b) => a - b)[this.#recent.length >> 1];
    const target = Math.min(this.#start + Judge.STRAY, Math.max(this.#start - Judge.STRAY, middle));
    this.delay += (target - this.delay) * 0.3;
  }

  // Marks notes that can no longer be hit, and returns them.
  sweep(now) {
    const missed = this.notes.filter((n) => !n.result && now > n.time + this.delay + this.window + Judge.NAMING);
    for (const note of missed) note.result = 'missed';
    if (missed.length) this.streak = 0;
    return missed;
  }

  summary() {
    const hits = this.notes.filter((n) => n.off !== undefined);
    const roles = {};
    for (const note of this.notes) {
      const r = (roles[note.role] ??= { hit: 0, total: 0 });
      r.total++;
      if (note.off !== undefined) r.hit++;
    }
    // The misses, grouped by note, with whatever was heard in their place.
    const missed = new Map();
    for (const note of this.notes.filter((n) => n.off === undefined)) {
      const group = missed.get(note.midi) ?? { midi: note.midi, string: note.string, count: 0, heard: new Set() };
      group.count++;
      for (const midi of note.heard ?? []) group.heard.add(midi);
      missed.set(note.midi, group);
    }
    return {
      missed: [...missed.values()].sort((a, b) => b.count - a.count).map((g) => ({ ...g, heard: [...g.heard] })),
      hit: hits.length,
      total: this.notes.length,
      perfect: hits.filter((n) => n.result === 'perfect').length,
      averageOff: hits.length ? hits.reduce((sum, n) => sum + n.off, 0) / hits.length : 0,
      roles,
    };
  }
}
