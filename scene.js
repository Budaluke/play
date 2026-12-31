// Everything 3D: the highway, the notes, the sky, and the sparks. It is told
// what time it is and what was hit, and knows nothing about sound or scoring.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { BEATS_PER_BAR, ROLES } from './level.js';

const LANES = ['E', 'A', 'D', 'G'];
const LANE_WIDTH = 1.7;
const ROAD_BEAT = 6;        // How far apart beats are, seen from behind.
const SIDE_BEAT = 3.4;      // Closer together from the side, to see further ahead.
const HIT_LINE = -0.6;      // Where the line sits from the side: -1 is the left edge.
const SIDE_TILT = 0.395;    // How far the side camera looks down, in radians.
const ROAD_LENGTH = 90;
const ROAD_WIDTH = LANES.length * LANE_WIDTH + 0.6;
const SPARKS = 400;
const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0));
const STILL = matchMedia('(prefers-reduced-motion: reduce)').matches;

const glow = (color, strength = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(strength) });

function textTexture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  draw(g);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export class Scene {
  #labels = new Map();
  #sparks = Array.from({ length: SPARKS }, () => ({ life: 0, at: new THREE.Vector3(), speed: new THREE.Vector3() }));
  #nextSpark = 0;
  #last = 0;
  #kick = 0;
  #ray = new THREE.Raycaster();
  side = false;             // Seen from the side, with the strings running across.
  beatDepth = ROAD_BEAT;
  hold = 0;                 // Beats a note waits at the line for its pluck to arrive.

  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0612);
    this.scene.fog = new THREE.Fog(0x160a24, 35, 95);
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.1, 400);
    this.scene.add(new THREE.HemisphereLight(0xd9b8ff, 0x201030, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(2, 8, 6);
    this.scene.add(key);

    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.5, 0.75);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.#buildSky();
    this.#buildRoad();
    this.#buildSparks();
    this.road = new THREE.Group();   // Notes, bar lines, and chord signs.
    this.scene.add(this.road);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const { innerWidth: width, innerHeight: height } = window;
    const ratio = Math.min(devicePixelRatio, 1.5);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(width, height);
    this.camera.aspect = width / height;
    this.#placeCamera();
  }

  #placeCamera() {
    const { camera } = this;
    if (this.side) {
      // Beside the road, looking across it, moved along so the hit line is on
      // the left and most of the view is what is coming.
      const back = Math.max(1, 1.5 / camera.aspect);
      const [across, up] = [11 * back, 8 * back];
      const away = across * Math.cos(SIDE_TILT) + up * Math.sin(SIDE_TILT);
      const along = HIT_LINE * away * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
      camera.position.set(across, up, along);
      camera.lookAt(across - Math.cos(SIDE_TILT), up - Math.sin(SIDE_TILT), along);
      // A smaller sun, half set, to the right of the words at the top.
      this.sun.position.set(95 * camera.aspect / 1.78, up, -190);
      this.sun.scale.setScalar(0.6);
    } else {
      // A narrow window needs to stand further back to fit the road.
      const back = Math.max(1, 1.25 / camera.aspect);
      camera.position.set(0, 5.2 * back, 6.6 * back);
      camera.lookAt(0, 0.4, -9);
      this.sun.position.set(0, 13, -190);
      this.sun.scale.setScalar(1);
    }
    camera.updateProjectionMatrix();
  }

  #buildSky() {
    this.sky = new THREE.Group();        // Turned to stay behind whatever is in view.
    this.scene.add(this.sky);
    this.sun = new THREE.Mesh(new THREE.CircleGeometry(34, 64), new THREE.ShaderMaterial({
      fog: false,
      transparent: true,
      vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // A sunset fading from gold to magenta, with gaps that widen downward.
      fragmentShader: `varying vec2 v; void main() {
        vec3 c = mix(vec3(0.75, 0.05, 0.55), vec3(1.0, 0.62, 0.2), smoothstep(0.25, 0.95, v.y));
        float gap = step(v.y, 0.62) * step(fract(v.y * 16.0), (0.62 - v.y) * 1.3);
        gl_FragColor = vec4(c * 0.8, 1.0 - gap); }`,
    }));
    this.sky.add(this.sun);

    const spots = [];
    for (let i = 0; i < 900; i++) {
      spots.push((Math.random() - 0.5) * 420, 8 + Math.random() * 150, -200 - Math.random() * 40);
    }
    const stars = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
    this.sky.add(new THREE.Points(stars, new THREE.PointsMaterial({ color: 0xcdb6ff, size: 0.8, fog: false })));

    // Hills on both sides. The pattern repeats, so they can scroll forever.
    this.hillStep = 5;
    this.hillRepeat = 8 * this.hillStep;
    this.hills = [-1, 1].map((side) => {
      const shape = new THREE.PlaneGeometry(70, 200, 14, 200 / this.hillStep).rotateX(-Math.PI / 2);
      const p = shape.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const away = (p.getX(i) * side + 35) / 70;     // 0 beside the road, 1 far out.
        const row = Math.round(p.getZ(i) / this.hillStep);
        const bump = Math.abs(Math.sin(p.getX(i) * 0.5) + Math.sin((row * Math.PI) / 4 + p.getX(i)));
        p.setY(i, away * (2 + bump * 8));
      }
      const hill = new THREE.Group();
      hill.add(new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ color: 0x12081d, polygonOffset: true, polygonOffsetFactor: 1 })));
      hill.add(new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ color: 0x7a2fc0, wireframe: true })));
      hill.position.set(side * (ROAD_WIDTH / 2 + 36), -1.2, 0);
      this.scene.add(hill);
      return hill;
    });
  }

  #buildRoad() {
    const bed = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH, 0.2, ROAD_LENGTH + 8), new THREE.MeshStandardMaterial({ color: 0x1a0f26, roughness: 0.4, metalness: 0.3 }));
    bed.position.set(0, -0.12, -ROAD_LENGTH / 2 + 4);
    this.scene.add(bed);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.25, ROAD_LENGTH + 8), glow(0xb35cff, 1.5));
      rail.position.set((side * ROAD_WIDTH) / 2, 0, bed.position.z);
      this.scene.add(rail);
    }
    this.line = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH, 0.06, 0.12), glow(0xffffff));
    this.line.position.y = 0.02;
    this.scene.add(this.line);

    // One string per lane, thicker for lower notes, with a ring to aim for.
    this.lanes = new Map(LANES.map((name, i) => {
      const thick = 0.05 - i * 0.009;
      const string = new THREE.Mesh(new THREE.CylinderGeometry(thick, thick, ROAD_LENGTH, 6).rotateX(Math.PI / 2), glow(0x9d86b5, 0.6));
      string.position.set(0, 0.03, -ROAD_LENGTH / 2);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.05, 10, 40).rotateX(-Math.PI / 2), glow(0xe8d5ff, 0.8));
      ring.position.y = 0.06;
      const letter = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true }));
      letter.scale.set(0.9, 0.9, 1);
      const group = new THREE.Group();
      group.add(string, ring, letter);
      this.scene.add(group);
      return [name, { group, ring, letter, flash: 0 }];
    }));
  }

  #buildSparks() {
    this.sparkMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), new THREE.MeshBasicMaterial(), SPARKS);
    this.sparkMesh.frustumCulled = false;
    for (let i = 0; i < SPARKS; i++) {
      this.sparkMesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
      this.sparkMesh.setColorAt(i, new THREE.Color(1, 1, 1));
    }
    this.scene.add(this.sparkMesh);
  }

  // The fret number always faces the player, and is drawn over the note.
  #noteLabel(fret) {
    if (!this.#labels.has(fret)) {
      this.#labels.set(fret, new THREE.SpriteMaterial({
        transparent: true,
        depthTest: false,
        map: textTexture(128, 128, (g) => {
          g.font = '900 112px system-ui, sans-serif';
          g.lineWidth = 16;
          g.lineJoin = 'round';
          g.strokeStyle = '#12081d';
          g.strokeText(String(fret), 64, 70);
          g.fillStyle = '#ffffff';
          g.fillText(String(fret), 64, 70);
        }),
      }));
    }
    return this.#labels.get(fret);
  }

  // Puts a song on the road. fretOf(note) allows for the tuning. view: 'road' or
  // 'side'. keys: a key to show on each string, low to high, when playing with them.
  load(level, { view = 'road', leftHanded, fretOf, lowString, keys = null }) {
    this.side = view !== 'road';
    // Recordings can have notes close together, so they get more room.
    this.beatDepth = (this.side ? SIDE_BEAT : ROAD_BEAT) * (level.song ? 1.5 : 1);
    this.sky.rotation.y = this.side ? Math.PI / 2 : 0;
    this.hills[1].visible = !this.side;      // This one would be in front of the camera.
    this.hills[0].scale.y = this.side ? 0.45 : 1;    // Low enough to see the sun over.
    this.#placeCamera();
    this.road.traverse((item) => {
      if (item.userData.own) { item.geometry?.dispose(); item.material.map?.dispose(); item.material.dispose(); }
    });
    this.road.clear();

    // From behind, chord-diagram order: low string on the left, or mirrored for
    // a lefty. From the side, the right of the road is the bottom of the screen,
    // and the low string is always there, as in tab.
    const lowOnRight = this.side || leftHanded;
    LANES.forEach((name, i) => {
      const lane = this.lanes.get(name);
      lane.x = (i - (LANES.length - 1) / 2) * LANE_WIDTH * (lowOnRight ? -1 : 1);
      lane.group.position.x = lane.x;
      lane.letter.material.map?.dispose();
      lane.letter.material.map = textTexture(128, 128, (g) => {
        if (keys) {
          // Dark, because anything bright here glows until it cannot be read.
          g.fillStyle = '#2b1a38';
          g.strokeStyle = '#b9a3c9';
          g.lineWidth = 6;
          g.beginPath();
          g.roundRect(8, 8, 112, 112, 24);
          g.fill();
          g.stroke();
        }
        g.fillStyle = '#d9c8e6';
        g.font = '800 84px system-ui, sans-serif';
        g.fillText(keys ? keys[i] : name === 'E' ? lowString : name, 64, 68);
      });
      lane.letter.material.needsUpdate = true;
      // A key cap is taller than a letter, so it sits higher to clear the road.
      lane.letter.position.set(0, keys ? 0.5 : 0.25, keys ? 1.6 : 1.35);
    });

    const gem = new RoundedBoxGeometry(1.25, 0.42, 0.95, 4, 0.16);
    this.gems = level.notes.map((note) => {
      const { color } = ROLES[note.role];
      const group = new THREE.Group();
      const body = new THREE.Mesh(gem, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.3, roughness: 0.45 }));
      const label = new THREE.Sprite(this.#noteLabel(fretOf(note)));
      label.scale.set(1.15, 1.15, 1);
      label.position.y = 0.2;
      label.renderOrder = 1;
      const tailLength = Math.max(0.1, note.length * this.beatDepth - 1.6);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, tailLength), glow(color, 0.75));
      tail.position.set(0, -0.12, -tailLength / 2 - 0.4);
      body.userData.own = tail.userData.own = true;
      group.add(body, label, tail);
      group.position.set(this.lanes.get(note.string).x, 0.32, -note.beat * this.beatDepth);
      this.road.add(group);
      return { group, body, tail, note, state: 'coming', room: Infinity };
    });
    // A waiting note has to be gone before the next one on its string arrives.
    for (const [i, gem] of this.gems.entries()) {
      const next = level.notes.slice(i + 1).find((n) => n.string === gem.note.string);
      if (next) gem.room = (next.beat - gem.note.beat) * 0.6;
    }

    const lines = level.lines ?? Array.from({ length: level.beats + 1 }, (_, beat) => ({ beat, strong: beat % BEATS_PER_BAR === 0 }));
    for (const { beat, strong: bar } of lines) {
      const mark = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH, 0.02, bar ? 0.1 : 0.04), glow(bar ? 0xb35cff : 0x57406b, bar ? 1 : 0.8));
      mark.userData.own = true;
      mark.position.set(0, 0, -beat * this.beatDepth);
      this.road.add(mark);
    }
    for (const { start, chord } of level.bars) {
      const sign = new THREE.Sprite(new THREE.SpriteMaterial({
        transparent: true,
        depthWrite: false,
        map: textTexture(512, 160, (g) => {
          g.fillStyle = '#f6ecff';
          g.font = '900 120px system-ui, sans-serif';
          g.fillText(chord, 256, 84);
        }),
      }));
      sign.userData.own = true;
      sign.scale.set(4.6, 1.44, 1);
      const beside = this.side || leftHanded ? -1 : 1;
      sign.position.set(beside * (ROAD_WIDTH / 2 + (this.side ? 1.4 : 2.6)), 1.6, -start * this.beatDepth);
      this.road.add(sign);
    }
  }

  // The string nearest a point on the screen, or null above the horizon.
  stringAt(x, y) {
    const { clientWidth, clientHeight } = this.renderer.domElement;
    this.#ray.setFromCamera(new THREE.Vector2((x / clientWidth) * 2 - 1, 1 - (y / clientHeight) * 2), this.camera);
    const spot = this.#ray.ray.intersectPlane(GROUND, new THREE.Vector3());
    const away = (name) => Math.abs(this.lanes.get(name).x - spot.x);
    return spot && LANES.reduce((best, name) => (away(name) < away(best) ? name : best));
  }

  // index: which note in the level was hit.
  hit(index, perfect) {
    const gem = this.gems[index];
    gem.state = 'hit';
    gem.group.visible = false;
    const lane = this.lanes.get(gem.note.string);
    lane.flash = 1;
    lane.ring.material.color.set(ROLES[gem.note.role].color).multiplyScalar(2);
    this.#kick = perfect ? 1 : 0.5;
    const color = new THREE.Color(ROLES[gem.note.role].color).multiplyScalar(1.8);
    for (let i = 0; i < (perfect ? 45 : 22); i++) {
      const n = this.#nextSpark++ % SPARKS;
      const spark = this.#sparks[n];
      const angle = Math.random() * Math.PI * 2;
      const out = 1 + Math.random() * 4;
      spark.life = 0.5 + Math.random() * 0.5;
      spark.at.set(lane.x, 0.4, 0);
      spark.speed.set(Math.cos(angle) * out, 3 + Math.random() * 6, Math.sin(angle) * out);
      this.sparkMesh.setColorAt(n, color);
    }
    this.sparkMesh.instanceColor.needsUpdate = true;
  }

  miss(index) {
    const gem = this.gems[index];
    gem.state = 'missed';
    gem.body.material.color.set(0x4a3a57);
    gem.body.material.emissiveIntensity = 0;
    gem.tail.visible = false;
  }

  // The line jumps whenever a string is plucked, before the note has a name.
  // string: the lane where a note is due, whose ring lights up at once.
  pluck(string) {
    this.line.scale.set(1, 1, 3.5);
    if (!string) return;
    const lane = this.lanes.get(string);
    lane.flash = 0.6;
    lane.ring.material.color.set(0xffffff).multiplyScalar(1.6);
  }

  // beat: where the song is. seconds: a clock that keeps going in the menu.
  render(beat, seconds) {
    const step = Math.min(0.05, seconds - this.#last);
    this.#last = seconds;

    this.road.position.z = beat * this.beatDepth;
    for (const { group, body, note, state, room } of this.gems ?? []) {
      const ahead = note.beat - beat;
      // The pluck takes time to get in and be named, so a note stays on the line
      // until then, and does not slide past as if it had been missed.
      const waited = Math.min(Math.max(0, -ahead), this.hold, room);
      group.position.z = -(note.beat + waited) * this.beatDepth;
      if (state === 'coming') body.material.emissiveIntensity = waited > 0 ? 0.8 : 0.3;
      group.visible = state !== 'hit' && ahead > (this.side ? -3 : -1.2) && ahead < ROAD_LENGTH / this.beatDepth;
    }
    for (const item of this.road.children) {
      if (item.isSprite) item.visible = item.position.z + this.road.position.z < (this.side ? 12 : 3);
    }

    const travel = STILL ? 0 : (beat * this.beatDepth) % this.hillRepeat;
    for (const hill of this.hills) hill.position.z = (this.side ? -30 : -60) + (travel + this.hillRepeat) % this.hillRepeat;

    for (const lane of this.lanes.values()) {
      if (lane.flash <= 0) continue;
      lane.flash = Math.max(0, lane.flash - step * 3.5);
      lane.ring.scale.setScalar(1 + lane.flash * 0.5);
      if (lane.flash === 0) lane.ring.material.color.set(0xe8d5ff).multiplyScalar(0.8);
    }
    this.line.scale.z += (1 - this.line.scale.z) * Math.min(1, step * 10);
    this.#kick = Math.max(0, this.#kick - step * 3);
    this.bloom.strength = 0.55 + (STILL ? 0 : this.#kick * 0.35);

    const place = new THREE.Matrix4();
    this.#sparks.forEach((spark, i) => {
      if (spark.life <= 0) return;
      spark.life -= step;
      spark.speed.y -= 14 * step;
      spark.at.addScaledVector(spark.speed, step);
      const size = Math.max(0, spark.life) * 1.6;
      this.sparkMesh.setMatrixAt(i, place.makeScale(size, size, size).setPosition(spark.at));
    });
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.composer.render();
  }
}
