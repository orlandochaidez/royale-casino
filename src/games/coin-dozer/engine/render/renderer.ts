/**
 * Three.js view of the machine. Reads poses from the physics world every frame; never changes the simulation.
 * Everything themed (materials, decorations, particles, coin looks) is rebuilt by setTheme() and the old assets
 * are disposed. Quality levels change only rendering cost (pixel ratio, shadows, bloom, particle counts).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { COIN_TYPES, type CoinType } from '../../economy/config';
import { M } from '../../physics/machine';
import type { DozerController } from '../controller';
import type { GameEvent } from '../game';
import type { DozerTheme } from '../../themes/types';
import { coinEdge, coinFace, CounterTexture, floorTexture, gradient, MarqueeTexture, sprite, stripes } from './textures';
import { buildDecor, disposeTree, type DecorBuild, type Quality } from './decor';

export type CameraPreset = 'classic' | 'elevated' | 'closeup' | 'wide';
export const CAMERA_PRESETS: { id: CameraPreset; label: string }[] = [
  { id: 'classic', label: 'Classic' },
  { id: 'elevated', label: 'Elevated' },
  { id: 'closeup', label: 'Close-up' },
  { id: 'wide', label: 'Wide cabinet' },
];
const PRESETS: Record<CameraPreset, { pos: [number, number, number]; look: [number, number, number]; fov: number; halfW: number }> = {
  classic: { pos: [0, 11.6, 15.0], look: [0, 1.0, -0.9], fov: 47, halfW: 6.4 },
  elevated: { pos: [0, 17.5, 8.5], look: [0, 0, -1.2], fov: 42, halfW: 6.2 },
  closeup: { pos: [0, 4.6, 9.8], look: [0, 0.4, 1.6], fov: 40, halfW: 4.6 },
  wide: { pos: [0, 9.5, 27], look: [0, 1.5, -3], fov: 40, halfW: 13 },
};

const CAP = 700; // instances per coin type
const FX_MAX = 40;

interface FxCoin {
  t: CoinType;
  p: THREE.Vector3;
  v: THREE.Vector3;
  q: THREE.Quaternion;
  w: THREE.Vector3;
  age: number;
}

export class DozerRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private envTex: THREE.Texture;
  private themed = new THREE.Group();
  private decor: DecorBuild | null = null;
  private coinGeo: THREE.CylinderGeometry;
  private coinMeshes = new Map<CoinType, THREE.InstancedMesh>();
  private pusher!: THREE.Mesh;
  private marquee = new MarqueeTexture();
  private counter = new CounterTexture();
  counterText = '';
  private aimGroup = new THREE.Group();
  private ring!: THREE.Mesh;
  private ghost!: THREE.Mesh;
  private snow: THREE.Points | null = null;
  private burst: { pts: THREE.Points; vel: Float32Array; life: Float32Array; next: number } | null = null;
  private fx: FxCoin[] = [];
  private keyLight!: THREE.DirectionalLight;
  private rimA!: THREE.PointLight;
  private rimB!: THREE.PointLight;
  private ambient!: THREE.HemisphereLight;
  private debugGroup: THREE.Group | null = null;
  private t = 0;
  private camPos = new THREE.Vector3(...PRESETS.classic.pos);
  private camLook = new THREE.Vector3(...PRESETS.classic.look);
  private preset: CameraPreset = 'classic';
  private zoom = 1;
  private celebrate = 0;
  private flash = 0;
  aimX = 0;
  theme!: DozerTheme;
  quality: Quality;
  reducedMotion = false;
  marqueeLine = '';
  private dummy = new THREE.Object3D();
  private raycaster = new THREE.Raycaster();
  private aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -M.pusher.height);

  constructor(
    readonly canvas: HTMLCanvasElement,
    private ctl: DozerController,
    theme: DozerTheme,
    quality: Quality,
  ) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality !== 'low', powerPreference: 'high-performance', alpha: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.envTex = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    this.scene.environment = this.envTex;
    (this.scene as any).environmentIntensity = 0.55;
    this.coinGeo = new THREE.CylinderGeometry(M.coin.radius, M.coin.radius, M.coin.halfHeight * 2, 40, 1, false);
    this.scene.add(this.themed, this.aimGroup);
    this.buildLights();
    this.setQuality(quality);
    this.setTheme(theme);
  }

  // ---------- setup ----------
  private buildLights() {
    this.ambient = new THREE.HemisphereLight('#ffffff', '#202030', 0.6);
    this.keyLight = new THREE.DirectionalLight('#ffffff', 2.4);
    this.keyLight.position.set(4, 16, 10);
    this.keyLight.target.position.set(0, 0, -1);
    const sc = this.keyLight.shadow.camera;
    sc.left = -8; sc.right = 8; sc.top = 9; sc.bottom = -9; sc.near = 2; sc.far = 40;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.02;
    this.rimA = new THREE.PointLight('#ff3046', 30, 30, 1.6);
    this.rimA.position.set(-7, 6, 4);
    this.rimB = new THREE.PointLight('#2bff8a', 30, 30, 1.6);
    this.rimB.position.set(7, 6, 4);
    this.scene.add(this.ambient, this.keyLight, this.keyLight.target, this.rimA, this.rimB);
  }

  setQuality(q: Quality) {
    this.quality = q;
    const dpr = Math.min(window.devicePixelRatio || 1, q === 'high' ? 2 : q === 'medium' ? 1.5 : 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.shadowMap.enabled = q !== 'low';
    this.keyLight.castShadow = q !== 'low';
    const sz = q === 'high' ? 2048 : 1024;
    if (this.keyLight.shadow.mapSize.x !== sz) {
      this.keyLight.shadow.mapSize.set(sz, sz);
      this.keyLight.shadow.map?.dispose();
      (this.keyLight.shadow as any).map = null;
    }
    this.composer?.dispose();
    this.composer = null;
    this.bloom = null;
    if (q !== 'low') {
      const c = new EffectComposer(this.renderer);
      c.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.12, 1.15);
      c.addPass(this.bloom);
      c.addPass(new OutputPass());
      this.composer = c;
    }
    this.resize();
    if (this.theme) this.setTheme(this.theme); // particle counts and decor detail follow quality
  }

  /** Swap the skin: free every themed asset, build the new ones. Simulation untouched. */
  setTheme(theme: DozerTheme) {
    this.theme = theme;
    // release
    disposeTree(this.themed);
    this.themed.clear();
    for (const m of this.coinMeshes.values()) this.scene.remove(m);
    this.coinMeshes.clear();
    if (this.snow) {
      this.scene.remove(this.snow);
      this.snow.geometry.dispose();
      (this.snow.material as THREE.Material).dispose();
      this.snow = null;
    }
    if (this.burst) {
      this.scene.remove(this.burst.pts);
      this.burst.pts.geometry.dispose();
      (this.burst.pts.material as THREE.Material).dispose();
      this.burst = null;
    }
    this.aimGroup.children.forEach((c) => disposeTree(c));
    this.aimGroup.clear();
    (this.scene.background as THREE.Texture | null)?.dispose?.();
    // build
    const c = theme.colors;
    this.scene.background = gradient(c.bgTop, c.bgBottom);
    this.scene.fog = new THREE.Fog(c.fog, 30, 70);
    this.renderer.toneMappingExposure = theme.lighting.exposure;
    this.ambient.color.set(theme.lighting.ambient);
    this.ambient.groundColor.set(c.bgBottom);
    this.ambient.intensity = theme.lighting.ambientI;
    this.keyLight.color.set(theme.lighting.key);
    this.keyLight.intensity = theme.lighting.keyI;
    this.rimA.color.set(theme.lighting.rimA);
    this.rimB.color.set(theme.lighting.rimB);
    this.rimA.intensity = this.rimB.intensity = theme.lighting.rimI * 7;
    this.buildCabinet(theme);
    this.buildCoins(theme);
    this.buildAim(theme);
    this.buildParticles(theme);
    this.decor = buildDecor(theme, this.quality);
    this.themed.add(this.decor.group);
  }

  private buildCabinet(theme: DozerTheme) {
    const c = theme.colors, k = theme.cabinet;
    const g = this.themed;
    const shadow = this.quality !== 'low';
    const mat = (color: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color, ...o });
    const body = mat(c.cabinet, { metalness: k.metalness, roughness: k.roughness });
    const trim = mat(c.trim, { metalness: k.trimMetalness, roughness: k.trimRoughness });
    const rail = mat(c.rail, { metalness: 1, roughness: 0.18 });
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, cast = shadow, recv = shadow) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = cast;
      mesh.receiveShadow = recv;
      g.add(mesh);
      return mesh;
    };
    // playfield
    const ft = floorTexture(c.floor, c.floorAlt, c.floorLine);
    ft.repeat.set(1.6, 1.6);
    const floorLen = M.frontZ - M.upperWallZ;
    box(M.halfW * 2, 0.3, floorLen, mat('#ffffff', { map: ft, roughness: 0.55, metalness: 0.15 }), 0, -0.15, (M.frontZ + M.upperWallZ) / 2, false, true);
    // front lip (chrome) + LED strip
    box(M.halfW * 2 + 0.2, 0.22, 0.22, rail, 0, -0.12, M.frontZ + 0.08);
    const ledMat = new THREE.MeshStandardMaterial({ color: c.ledB, emissive: c.ledB, emissiveIntensity: 2.2 });
    box(M.halfW * 2, 0.08, 0.06, ledMat, 0, -0.3, M.frontZ + 0.2, false, false);
    // cabinet base with payout tray
    const baseD = 9;
    box(M.halfW * 2 + 2.4, 5.8, baseD, body, 0, -3.25, M.frontZ - baseD / 2 + 0.05);
    box(M.halfW * 2 + 2.4, 2.4, 2.4, body, 0, -5.0, M.frontZ + 1.2);
    // payout chute: dark recess + chrome tray front
    box(M.halfW * 2 - 0.4, 0.12, 1.9, mat('#0b0b12', { roughness: 0.4, metalness: 0.6 }), 0, -3.75, M.frontZ + 1.0, false, true);
    box(M.halfW * 2 + 0.6, 0.6, 0.2, rail, 0, -3.5, M.frontZ + 2.05);
    // chute back face below the playfield edge, with the coin counter strip
    box(M.halfW * 2 + 0.2, 3.3, 0.2, mat('#120a10', { metalness: 0.7, roughness: 0.35 }), 0, -2.0, M.frontZ - 0.05, false, true);
    // coin counter / win display strip on the chute face
    const counter = new THREE.Mesh(new THREE.PlaneGeometry(M.halfW * 1.2, 0.75), new THREE.MeshBasicMaterial({ map: this.counter.texture, toneMapped: false }));
    counter.position.set(0, -1.25, M.frontZ + 0.07);
    g.add(counter);
    // chase LEDs along the chute opening
    for (let i = 0; i < 22; i++) {
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshStandardMaterial({ color: [c.ledA, c.ledB, c.ledC][i % 3], emissive: [c.ledA, c.ledB, c.ledC][i % 3], emissiveIntensity: 2 }));
      led.position.set(-M.halfW + 0.3 + (i / 21) * (M.halfW * 2 - 0.6), -0.62, M.frontZ + 0.08);
      g.add(led);
    }
    // side cabinet columns (outside the glass)
    for (const s of [-1, 1]) {
      box(0.6, 13.6, 2.0, body, s * (M.halfW + 0.95), 0.8, M.frontZ + 0.5);
      box(0.6, 13.6, 0.4, trim, s * (M.halfW + 0.95), 0.8, M.frontZ + 1.55);
      box(0.6, 13.6, 2 * (M.frontZ - M.backZ) * 0.5, body, s * (M.halfW + 0.95), 0.8, (M.frontZ + M.upperWallZ - 4) / 2 - 1);
      // side drains (dark grilles where the shelf is open)
      box(0.55, 0.06, M.frontZ - M.sideWallEndZ, mat('#050508', { roughness: 0.9 }), s * (M.halfW + 0.3), -0.5, (M.frontZ + M.sideWallEndZ) / 2, false, true);
      // chrome rail on top of the glass
      const r = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, M.sideWallEndZ - M.upperWallZ, 12), rail);
      r.rotation.x = Math.PI / 2;
      r.position.set(s * (M.halfW + 0.25), M.wallHeight - 0.2, (M.sideWallEndZ + M.upperWallZ) / 2);
      g.add(r);
    }
    // glass: side walls + ceiling (physical transmission is too costly on phones: plain transparent + env reflections)
    const glass = new THREE.MeshStandardMaterial({
      color: k.glassTint, metalness: 0, roughness: 0.05, transparent: true, opacity: k.glassOpacity * 0.6, envMapIntensity: 0.35, side: THREE.DoubleSide, depthWrite: false,
    });
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(M.sideWallEndZ - M.upperWallZ, M.wallHeight), glass);
      p.rotation.y = Math.PI / 2;
      p.position.set(s * (M.halfW + 0.26), M.wallHeight / 2 - 0.2, (M.sideWallEndZ + M.upperWallZ) / 2);
      p.renderOrder = 2;
      g.add(p);
    }
    // the glass ceiling is left out of the picture (the camera looks through it); only its front frame shows
    const frame = new THREE.Mesh(new THREE.BoxGeometry(M.halfW * 2 + 0.5, 0.12, 0.12), rail);
    frame.position.set(0, M.ceilingY, M.sideWallEndZ - 0.4);
    g.add(frame);
    // upper back wall (behind the drop zone) + drop slot rail
    box(M.halfW * 2, M.ceilingY - M.pusher.height, 0.3, mat(c.cabinet, { metalness: k.metalness, roughness: k.roughness }), 0, M.pusher.height + (M.ceilingY - M.pusher.height) / 2 + 0.06, M.upperWallZ - 0.15, false, true);
    box(M.halfW * 2 + 0.4, 0.18, 0.5, trim, 0, M.ceilingY + 0.1, M.drop.z);
    // marquee / jackpot display
    const mq = new THREE.Mesh(new THREE.PlaneGeometry(M.halfW * 2 + 1.6, (M.halfW * 2 + 1.6) / 4), new THREE.MeshBasicMaterial({ map: this.marquee.texture, toneMapped: false }));
    mq.position.set(0, M.ceilingY + 2.25, M.upperWallZ - 0.32);
    g.add(mq);
    box(M.halfW * 2 + 2.4, 0.4, 0.8, trim, 0, M.ceilingY + 0.2, M.upperWallZ - 0.4);
    box(M.halfW * 2 + 2.4, 0.4, 0.8, trim, 0, M.ceilingY + 4.4, M.upperWallZ - 0.4);
    box(M.halfW * 2 + 2.4, 4.6, 0.5, body, 0, M.ceilingY + 2.3, M.upperWallZ - 0.7);
    // pusher (top like the floor, front face striped)
    const st = stripes(c.pusher, c.pusherStripe, 10);
    st.repeat.set(4, 0.5);
    const topMat = mat(c.pusher, { metalness: 0.25, roughness: 0.5 });
    const faceMat = mat('#ffffff', { map: st, metalness: 0.2, roughness: 0.3 });
    this.pusher = new THREE.Mesh(new THREE.BoxGeometry(M.halfW * 2 - 0.04, M.pusher.height, M.pusher.halfLen * 2), [topMat, topMat, topMat, topMat, faceMat, topMat]);
    this.pusher.castShadow = shadow;
    this.pusher.receiveShadow = shadow;
    g.add(this.pusher);
    // chrome cap on the pusher's front edge
    const cap = new THREE.Mesh(new THREE.BoxGeometry(M.halfW * 2 - 0.04, 0.08, 0.1), rail);
    cap.position.set(0, M.pusher.height / 2 - 0.02, M.pusher.halfLen - 0.03);
    this.pusher.add(cap);
  }

  private buildCoins(theme: DozerTheme) {
    for (const t of COIN_TYPES) {
      const look = theme.coins[t];
      const face = coinFace(look, this.quality === 'low' ? 128 : 256);
      const faceMat = new THREE.MeshStandardMaterial({
        map: face.map, bumpMap: face.bump, bumpScale: 2.2, metalness: look.metalness, roughness: look.roughness, envMapIntensity: 1.3,
        ...(look.glow ? { emissive: new THREE.Color(look.glow), emissiveIntensity: 0.22, emissiveMap: face.map } : {}),
      });
      const edgeMat = new THREE.MeshStandardMaterial({ map: coinEdge(look), metalness: look.metalness, roughness: look.roughness + 0.1, envMapIntensity: 1.2 });
      const mesh = new THREE.InstancedMesh(this.coinGeo, [edgeMat, faceMat, faceMat], CAP);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = this.quality !== 'low';
      mesh.receiveShadow = this.quality !== 'low';
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.coinMeshes.set(t, mesh);
      this.themed.add(mesh);
    }
  }

  private buildAim(theme: DozerTheme) {
    const ringMat = new THREE.MeshBasicMaterial({ color: theme.ui.drop, transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.56, 40), ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ghost = new THREE.Mesh(this.coinGeo, new THREE.MeshBasicMaterial({ color: theme.ui.drop, transparent: true, opacity: 0.35, toneMapped: false, depthWrite: false }));
    const line = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, M.drop.y - M.pusher.height, 6), new THREE.MeshBasicMaterial({ color: theme.ui.drop, transparent: true, opacity: 0.35, toneMapped: false }));
    line.position.y = (M.drop.y - M.pusher.height) / 2;
    line.name = 'line';
    this.aimGroup.add(this.ring, this.ghost, line);
  }

  private buildParticles(theme: DozerTheme) {
    const p = theme.particles;
    const n = Math.round(p.count * (this.quality === 'low' ? 0.3 : this.quality === 'medium' ? 0.6 : 1) * (this.reducedMotion ? 0.3 : 1));
    const pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 40;
      pos[i * 3 + 1] = Math.random() * 26 - 6;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 36 - 4;
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    const rising = p.kind === 'bubbles' || p.kind === 'embers' || p.kind === 'sparks';
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: p.kind === 'snow' || p.kind === 'leaves' ? THREE.NormalBlending : THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uMap: { value: sprite(p.kind === 'snow' ? 'flake' : p.kind === 'bubbles' ? 'ring' : 'dot') },
        uColor: { value: new THREE.Color(p.color) },
        uDir: { value: rising ? 1 : -1 },
        uScale: { value: this.renderer.getPixelRatio() * 60 },
        uBoost: { value: 1 },
      },
      vertexShader: /* glsl */ `
        attribute float seed; uniform float uTime, uDir, uScale, uBoost; varying float vA;
        void main(){
          vec3 p = position;
          float sp = (0.6 + seed * 1.2) * uBoost;
          p.y = mod(p.y + uDir * uTime * sp + 6.0, 26.0) - 6.0;
          p.x += sin(uTime * 0.6 + seed * 40.0) * 0.8;
          p.z += cos(uTime * 0.4 + seed * 30.0) * 0.5;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uScale * (0.06 + seed * 0.08) * (10.0 / -mv.z);
          vA = 0.45 + 0.55 * seed;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform vec3 uColor; varying float vA;
        void main(){ vec4 t = texture2D(uMap, gl_PointCoord); if (t.a < 0.05) discard; gl_FragColor = vec4(uColor, t.a * vA); }`,
    });
    this.snow = new THREE.Points(geo, mat);
    this.snow.frustumCulled = false;
    this.scene.add(this.snow);
    // collection bursts
    const bn = 400;
    const bpos = new Float32Array(bn * 3).fill(-999), bcol = new Float32Array(bn * 3);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(bpos, 3));
    bg.setAttribute('color', new THREE.BufferAttribute(bcol, 3));
    const bm = new THREE.PointsMaterial({ size: 0.28, map: sprite('dot'), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const pts = new THREE.Points(bg, bm);
    pts.frustumCulled = false;
    this.scene.add(pts);
    this.burst = { pts, vel: new Float32Array(bn * 3), life: new Float32Array(bn), next: 0 };
  }

  // ---------- interaction ----------
  setCamera(p: CameraPreset) {
    this.preset = p;
  }
  get cameraPreset() {
    return this.preset;
  }
  zoomBy(f: number) {
    this.zoom = Math.max(0.7, Math.min(1.5, this.zoom * f));
  }

  /** Screen point -> aim x on the drop line (null when the ray misses the playfield plane). */
  pickAimX(clientX: number, clientY: number): number | null {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.aimPlane, hit)) return null;
    return Math.max(M.drop.minX, Math.min(M.drop.maxX, hit.x));
  }

  setDebug(on: boolean) {
    if (!on && this.debugGroup) {
      disposeTree(this.debugGroup);
      this.scene.remove(this.debugGroup);
      this.debugGroup = null;
    } else if (on && !this.debugGroup) {
      this.debugGroup = new THREE.Group();
      this.scene.add(this.debugGroup);
    }
  }

  /** Visual reactions to machine events. */
  onEvent(e: GameEvent) {
    if (e.k === 'collect') {
      this.spawnFx(e.t, e.x);
      const special = e.t !== 'bronze' && e.t !== 'silver' && e.t !== 'gold';
      this.emitBurst(new THREE.Vector3(e.x, 0.2, M.frontZ + 0.2), special ? 60 : 14, special ? 1.6 : 1);
      if (e.triggered.includes('celebration') || e.triggered.includes('jackpot')) this.celebrate = 6;
      if (e.triggered.length) this.flash = 1;
    }
  }

  private spawnFx(t: CoinType, x: number) {
    if (this.fx.length >= FX_MAX) this.fx.shift();
    this.fx.push({
      t,
      p: new THREE.Vector3(x, -0.1, M.frontZ + 0.25),
      v: new THREE.Vector3((Math.random() - 0.5) * 0.6, -1, 1.2 + Math.random() * 0.6),
      q: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 3, Math.random() * 3, 0)),
      w: new THREE.Vector3(Math.random() * 6, Math.random() * 2, Math.random() * 6),
      age: 0,
    });
  }

  private emitBurst(at: THREE.Vector3, n: number, power: number) {
    const b = this.burst;
    if (!b) return;
    const pos = b.pts.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = b.pts.geometry.getAttribute('color') as THREE.BufferAttribute;
    const cols = this.theme.particles.burst.map((c) => new THREE.Color(c));
    const total = b.life.length;
    for (let k = 0; k < n; k++) {
      const i = b.next;
      b.next = (b.next + 1) % total;
      pos.setXYZ(i, at.x, at.y, at.z);
      const a = Math.random() * Math.PI * 2, u = Math.random();
      b.vel[i * 3] = Math.cos(a) * u * 3 * power;
      b.vel[i * 3 + 1] = (2 + Math.random() * 4) * power;
      b.vel[i * 3 + 2] = Math.sin(a) * u * 3 * power;
      b.life[i] = 1;
      const c = cols[k % cols.length];
      col.setXYZ(i, c.r, c.g, c.b);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  resize() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.bloom?.setSize(w / 2, h / 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------- frame ----------
  frame(dt: number) {
    this.t += dt;
    const t = this.t;
    const phys = this.ctl.game.physics;
    // pusher
    this.pusher.position.set(0, M.pusher.height / 2, phys.pusherCenterZ());
    // coins
    const counts = new Map<CoinType, number>();
    for (const tp of COIN_TYPES) counts.set(tp, 0);
    const coins = this.ctl.game.coins;
    phys.forEachPose((id, p, q) => {
      const meta = coins.get(id);
      if (!meta) return;
      const mesh = this.coinMeshes.get(meta.t)!;
      const i = counts.get(meta.t)!;
      if (i >= CAP) return;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.quaternion.set(q.x, q.y, q.z, q.w);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
      counts.set(meta.t, i + 1);
    });
    // falling collected coins into the payout tray
    const trayY = -3.62;
    for (const f of this.fx) {
      f.age += dt;
      if (f.p.y > trayY) {
        f.v.y -= 30 * dt;
        f.p.addScaledVector(f.v, dt);
        const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler(f.w.x * dt, f.w.y * dt, f.w.z * dt));
        f.q.multiply(dq);
        if (f.p.y <= trayY) {
          f.p.y = trayY;
          f.v.set(0, 0, 0);
          f.q.setFromEuler(new THREE.Euler(0, Math.random() * 6, 0));
        }
      }
      const mesh = this.coinMeshes.get(f.t)!;
      const i = counts.get(f.t)!;
      if (i >= CAP) continue;
      const s = f.age > 3 ? Math.max(0, 1 - (f.age - 3)) : 1;
      this.dummy.position.copy(f.p);
      this.dummy.quaternion.copy(f.q);
      this.dummy.scale.setScalar(Math.max(0.001, s));
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
      counts.set(f.t, i + 1);
    }
    this.fx = this.fx.filter((f) => f.age < 4);
    for (const [tp, mesh] of this.coinMeshes) {
      mesh.count = counts.get(tp)!;
      mesh.instanceMatrix.needsUpdate = true;
    }
    // aim
    const swing = this.reducedMotion ? 0 : Math.sin(t * 4) * 0.04;
    this.aimGroup.position.set(this.aimX, M.pusher.height + 0.02, M.drop.z);
    this.ghost.position.set(0, M.drop.y - M.pusher.height + 0.3 + swing, 0);
    this.ring.scale.setScalar(1 + Math.sin(t * 5) * 0.06);
    // bursts
    if (this.burst) {
      const b = this.burst;
      const pos = b.pts.geometry.getAttribute('position') as THREE.BufferAttribute;
      let any = false;
      for (let i = 0; i < b.life.length; i++) {
        if (b.life[i] <= 0) continue;
        any = true;
        b.life[i] -= dt * 0.9;
        b.vel[i * 3 + 1] -= 9 * dt;
        pos.setXYZ(i, pos.getX(i) + b.vel[i * 3] * dt, pos.getY(i) + b.vel[i * 3 + 1] * dt, pos.getZ(i) + b.vel[i * 3 + 2] * dt);
        if (b.life[i] <= 0) pos.setXYZ(i, -999, -999, -999);
      }
      if (any) pos.needsUpdate = true;
      if (this.celebrate > 0 && !this.reducedMotion && Math.random() < 0.5) this.emitBurst(new THREE.Vector3((Math.random() - 0.5) * 10, 6 + Math.random() * 3, -2 + Math.random() * 4), 6, 1.2);
    }
    this.celebrate = Math.max(0, this.celebrate - dt);
    this.flash = Math.max(0, this.flash - dt * 1.5);
    if (this.snow) {
      const u = (this.snow.material as THREE.ShaderMaterial).uniforms;
      u.uTime.value = this.reducedMotion ? t * 0.3 : t;
      u.uBoost.value = 1 + this.celebrate * 0.5;
    }
    this.decor?.update(this.reducedMotion ? 0 : t);
    this.rimA.intensity = this.rimB.intensity = this.theme.lighting.rimI * 7 * (1 + this.flash * 1.5);
    // marquee
    const c = this.theme;
    this.marquee.draw({
      title: c.ui.title.toUpperCase(),
      line: this.marqueeLine,
      bg: c.colors.marquee,
      text: c.colors.marqueeText,
      accent: this.celebrate > 0 ? c.ui.special : c.ui.accent,
      leds: [c.colors.ledA, c.colors.ledB, c.colors.ledC],
      phase: t,
    });
    this.counter.draw(this.counterText || '0', c.colors.ledC, this.celebrate > 0);
    // camera: ease toward the preset, keep the cabinet width in view on narrow screens
    const pr = PRESETS[this.preset];
    const target = new THREE.Vector3(...pr.pos);
    const look = new THREE.Vector3(...pr.look);
    const dir = target.clone().sub(look);
    const dist = dir.length();
    const tanH = Math.tan(THREE.MathUtils.degToRad(pr.fov / 2)) * this.camera.aspect;
    const need = pr.halfW / tanH;
    const d = Math.max(dist, need) * this.zoom;
    target.copy(look).addScaledVector(dir.normalize(), d);
    if (!this.reducedMotion) target.x += Math.sin(t * 0.25) * 0.25;
    const k = 1 - Math.exp(-dt * 3);
    this.camPos.lerp(target, k);
    this.camLook.lerp(look, k);
    this.camera.fov = pr.fov;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    // collider debug view
    if (this.debugGroup) this.drawDebug();
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  private drawDebug() {
    const g = this.debugGroup!;
    disposeTree(g);
    g.clear();
    const mat = new THREE.MeshBasicMaterial({ color: '#00ffff', wireframe: true });
    const dyn = new THREE.MeshBasicMaterial({ color: '#ffff00', wireframe: true });
    for (const c of this.ctl.game.physics.colliders()) {
      const geo = c.shape === 'box' ? new THREE.BoxGeometry(c.he[0] * 2, c.he[1] * 2, c.he[2] * 2) : new THREE.CylinderGeometry(c.he[0], c.he[0], c.he[1] * 2, 12);
      const m = new THREE.Mesh(geo, c.dynamic ? dyn : mat);
      m.position.set(...c.p);
      m.quaternion.set(...c.q);
      g.add(m);
    }
  }

  dispose() {
    disposeTree(this.themed);
    disposeTree(this.aimGroup);
    this.snow?.geometry.dispose();
    this.burst?.pts.geometry.dispose();
    this.coinGeo.dispose();
    this.envTex.dispose();
    this.marquee.texture.dispose();
    this.counter.texture.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}
