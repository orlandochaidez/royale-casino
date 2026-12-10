/** Skin decorations around the machine (looks only). Every builder returns plain meshes; dispose() frees them. */
import * as THREE from 'three';
import type { Decoration, DozerTheme } from '../../themes/types';
import { M } from '../../physics/machine';
import { stripes } from './textures';

export type Quality = 'low' | 'medium' | 'high';
export interface DecorBuild {
  group: THREE.Group;
  /** emissive bulbs that twinkle (material per bulb colour) */
  twinkle: THREE.MeshStandardMaterial[];
  update(t: number): void;
}

const std = (color: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.1, ...o });
const glow = (color: string, i = 2.2) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: i, roughness: 0.4 });

const SIDE = M.halfW + 1.6;

export function buildDecor(theme: DozerTheme, q: Quality): DecorBuild {
  const group = new THREE.Group();
  const twinkle: THREE.MeshStandardMaterial[] = [];
  const spinners: THREE.Object3D[] = [];
  const bobbers: { o: THREE.Object3D; y: number; s: number }[] = [];
  const c = theme.colors;
  const leds = [c.ledA, c.ledB, c.ledC];
  const bulbMats = leds.map((l) => {
    const m = glow(l, 2.4);
    twinkle.push(m);
    return m;
  });
  const bulbGeo = new THREE.SphereGeometry(0.13, 10, 8);
  const seg = q === 'low' ? 10 : 20;

  const add = (d: Decoration) => {
    switch (d) {
      case 'xmas-tree': {
        const tree = new THREE.Group();
        const green = std('#0f6b34', { roughness: 0.8 });
        const tiers = [[3.4, 3.2, 0], [2.7, 2.8, 2.2], [2.0, 2.4, 4.1], [1.2, 2.0, 5.7]];
        for (const [r, h, y] of tiers) {
          const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), green);
          cone.position.y = y + h / 2;
          cone.castShadow = q !== 'low';
          tree.add(cone);
        }
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 1.2, 10), std('#5a3416'));
        trunk.position.y = -0.4;
        tree.add(trunk);
        const starMat = glow('#ffe14d', 3);
        twinkle.push(starMat);
        const st = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), starMat);
        st.position.y = 8.1;
        spinners.push(st);
        tree.add(st);
        // lights + ornaments spiralling round the tree
        const n = q === 'low' ? 30 : 70;
        for (let i = 0; i < n; i++) {
          const f = i / n;
          const y = 0.4 + f * 7.2;
          const r = 3.3 * (1 - f * 0.88) + 0.05;
          const a = f * Math.PI * 9;
          const bulb = new THREE.Mesh(i % 3 === 0 ? new THREE.SphereGeometry(0.26, 12, 10) : bulbGeo, i % 3 === 0 ? std(leds[i % 3], { metalness: 0.9, roughness: 0.15 }) : bulbMats[i % 3]);
          bulb.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
          tree.add(bulb);
        }
        tree.position.set(-SIDE - 4.2, -6, -7);
        tree.scale.setScalar(1.25);
        group.add(tree);
        const t2 = tree.clone();
        t2.position.set(SIDE + 4.6, -6, -9);
        t2.scale.setScalar(1.05);
        group.add(t2);
        break;
      }
      case 'candy-pillars': {
        const tx = stripes('#ffffff', '#d0142c', 8);
        tx.repeat.set(1, 4);
        const mat = std('#ffffff', { map: tx, roughness: 0.25, metalness: 0.05 });
        for (const s of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 11.5, 20), mat);
          p.position.set(s * (M.halfW + 1.9), -0.5, M.frontZ + 0.6);
          p.castShadow = q !== 'low';
          group.add(p);
          const hook = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.28, 12, 24, Math.PI), mat);
          hook.position.set(s * (M.halfW + 1.9) - s * 0.62, 5.25, M.frontZ + 0.6);
          if (s > 0) hook.rotation.y = Math.PI;
          group.add(hook);
        }
        break;
      }
      case 'presents': {
        const cols = ['#d0142c', '#0f8a3e', '#e7b53c', '#2a5bd7', '#ffffff'];
        const spots = [[-SIDE - 0.6, 4.4, 1.3], [-SIDE - 1.9, 3.4, 1.0], [-SIDE - 0.9, 2.4, 0.8], [SIDE + 0.8, 4.2, 1.2], [SIDE + 2.0, 3.0, 0.9], [SIDE + 1.0, 2.0, 0.7], [-SIDE - 3.2, -2, 1.4], [SIDE + 3.4, -3, 1.3]];
        spots.forEach(([x, z, s], i) => {
          const g = new THREE.Group();
          const box = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.85, s), std(cols[i % cols.length], { roughness: 0.45 }));
          box.castShadow = q !== 'low';
          g.add(box);
          const rib = std(cols[(i + 2) % cols.length], { metalness: 0.6, roughness: 0.3 });
          const r1 = new THREE.Mesh(new THREE.BoxGeometry(s * 1.02, s * 0.87, s * 0.16), rib);
          const r2 = new THREE.Mesh(new THREE.BoxGeometry(s * 0.16, s * 0.87, s * 1.02), rib);
          const bow = new THREE.Mesh(new THREE.TorusKnotGeometry(s * 0.16, s * 0.05, 32, 6, 2, 3), rib);
          bow.position.y = s * 0.5;
          g.add(r1, r2, bow);
          g.position.set(x, -6 + s * 0.42, z);
          g.rotation.y = i * 0.7;
          group.add(g);
        });
        break;
      }
      case 'string-lights': {
        // along the marquee top and down the cabinet sides
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 24; i++) {
          const f = i / 24;
          pts.push(new THREE.Vector3(-M.halfW - 0.8 + f * (2 * M.halfW + 1.6), 9.05 - Math.sin(f * Math.PI * 4) * 0.2, M.upperWallZ - 0.3));
        }
        for (const s of [-1, 1]) for (let i = 0; i <= 14; i++) pts.push(new THREE.Vector3(s * (M.halfW + 0.85), -5 + (i / 14) * 13.6, M.frontZ + 1.2));
        pts.forEach((p, i) => {
          const b = new THREE.Mesh(bulbGeo, bulbMats[i % 3]);
          b.position.copy(p);
          group.add(b);
        });
        break;
      }
      case 'snow-ground': {
        const g = new THREE.Mesh(new THREE.CircleGeometry(40, 48), std('#aab6d0', { roughness: 1 }));
        g.rotation.x = -Math.PI / 2;
        g.position.y = -6.02;
        g.receiveShadow = q !== 'low';
        group.add(g);
        for (let i = 0; i < 14; i++) {
          const m = new THREE.Mesh(new THREE.SphereGeometry(1 + (i % 3), 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), std('#b8c4dc', { roughness: 1 }));
          const a = (i / 14) * Math.PI * 2;
          m.position.set(Math.cos(a) * (16 + (i % 4) * 2), -6, Math.sin(a) * 12 - 6);
          m.scale.y = 0.4;
          group.add(m);
        }
        break;
      }
      case 'bells': {
        const gold = std('#ffcf33', { metalness: 1, roughness: 0.2 });
        for (const s of [-1, 1]) {
          const bell = new THREE.Mesh(new THREE.LatheGeometry([0, 0.1, 0.35, 0.5, 0.6, 0.62].map((r, i) => new THREE.Vector2(r, 0.9 - i * 0.18)), 20), gold);
          bell.position.set(s * (M.halfW + 0.2), 6.0, M.upperWallZ + 0.25);
          bobbers.push({ o: bell, y: 6.0, s: s });
          group.add(bell);
        }
        break;
      }
      case 'ornaments': {
        const cols = [c.ledA, c.ledB, c.ledC, '#ffffff'];
        for (let i = 0; i < (q === 'low' ? 6 : 14); i++) {
          const o = new THREE.Mesh(new THREE.SphereGeometry(0.3 + (i % 3) * 0.08, 16, 12), std(cols[i % 4], { metalness: 0.9, roughness: 0.12 }));
          o.position.set(-M.halfW - 0.4 + (i / 13) * (2 * M.halfW + 0.8), 8.4 - (i % 2) * 0.35, M.upperWallZ - 0.05);
          group.add(o);
        }
        break;
      }
      case 'wreath': {
        const w = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.32, 10, 28), std('#0f6b34', { roughness: 0.8 }));
        w.position.set(0, 10.6, M.upperWallZ - 0.4);
        group.add(w);
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          const b = new THREE.Mesh(bulbGeo, bulbMats[i % 3]);
          b.position.set(Math.cos(a) * 0.95, 10.6 + Math.sin(a) * 0.95, M.upperWallZ - 0.1);
          group.add(b);
        }
        const bow = new THREE.Mesh(new THREE.TorusKnotGeometry(0.28, 0.09, 40, 6, 2, 3), std('#d0142c'));
        bow.position.set(0, 9.6, M.upperWallZ - 0.1);
        group.add(bow);
        break;
      }
      case 'neon-tubes': {
        for (const [s, col] of [[-1, c.ledA], [1, c.ledB]] as const) {
          const m = glow(col, 3);
          twinkle.push(m);
          const tube = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 12, 4, 8), m);
          tube.position.set(s * (M.halfW + 1.0), 1, M.frontZ + 1.3);
          group.add(tube);
          const arc = new THREE.Mesh(new THREE.TorusGeometry(M.halfW + 1, 0.08, 6, 48, Math.PI), m);
          arc.position.set(0, 7.2, M.upperWallZ - 0.5 - (s > 0 ? 0.3 : 0));
          group.add(arc);
        }
        break;
      }
      case 'neon-grid': {
        const grid = new THREE.GridHelper(80, 40, new THREE.Color(c.ledA), new THREE.Color(c.ledC));
        grid.position.y = -6;
        group.add(grid);
        break;
      }
      case 'lanterns': {
        for (let i = 0; i < 6; i++) {
          const m = glow(i % 2 ? '#ff3b1f' : '#ffcf33', 1.8);
          twinkle.push(m);
          const l = new THREE.Mesh(new THREE.SphereGeometry(0.7, 16, 12), m);
          l.scale.y = 1.2;
          const x = (i < 3 ? -1 : 1) * (SIDE + 1.5 + (i % 3) * 1.6);
          l.position.set(x, 6 + (i % 3) * 1.2, -4 - (i % 3) * 2);
          bobbers.push({ o: l, y: l.position.y, s: i });
          group.add(l);
        }
        break;
      }
      case 'dragon-pillars': {
        const mat = std('#9c1014', { roughness: 0.3, metalness: 0.2 });
        const gold = std('#f2c14e', { metalness: 1, roughness: 0.2 });
        for (const s of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 12, 16), mat);
          p.position.set(s * (M.halfW + 1.25), -0.2, M.frontZ + 1.9);
          group.add(p);
          const coil = new THREE.Mesh(new THREE.TorusKnotGeometry(0.55, 0.12, 80, 8, 1, 6), gold);
          coil.position.copy(p.position);
          coil.scale.set(1, 7, 1);
          group.add(coil);
        }
        break;
      }
      case 'bubbles': {
        const m = new THREE.MeshPhysicalMaterial({ color: '#bff7ff', transmission: 0.6, roughness: 0.05, transparent: true, opacity: 0.45 });
        for (let i = 0; i < 16; i++) {
          const b = new THREE.Mesh(new THREE.SphereGeometry(0.2 + (i % 4) * 0.15, 12, 10), m);
          b.position.set((i % 2 ? 1 : -1) * (SIDE + 1 + (i % 5)), -4 + (i % 7) * 2, -6 + (i % 4) * 2);
          bobbers.push({ o: b, y: b.position.y, s: i });
          group.add(b);
        }
        break;
      }
      case 'coral': {
        const cols = ['#ff8fc8', '#ff6a5a', '#ffd1ec'];
        for (let i = 0; i < 8; i++) {
          const g = new THREE.Group();
          for (let k = 0; k < 5; k++) {
            const br = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 1.2 + k * 0.3, 4, 8), std(cols[i % 3]));
            br.rotation.z = (k - 2) * 0.35;
            br.position.y = 0.8;
            g.add(br);
          }
          g.position.set((i % 2 ? 1 : -1) * (SIDE + 1 + (i % 4) * 1.4), -5.6, -2 + (i % 3) * 2);
          group.add(g);
        }
        break;
      }
      case 'pumpkins': {
        for (let i = 0; i < 6; i++) {
          const g = new THREE.Group();
          const m = std('#ff7a1a', { roughness: 0.5 });
          for (let k = 0; k < 6; k++) {
            const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.7, 14, 10), m);
            lobe.scale.set(0.55, 0.8, 1);
            lobe.rotation.y = (k / 6) * Math.PI;
            g.add(lobe);
          }
          const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.4, 6), std('#3a5a1a'));
          stem.position.y = 0.6;
          g.add(stem);
          const face = glow('#ffb347', 2.5);
          twinkle.push(face);
          const eye = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.2, 3), face);
          eye.position.set(0, 0.1, 0.68);
          g.add(eye);
          g.position.set((i % 2 ? 1 : -1) * (SIDE + 0.8 + (i % 3) * 1.4), -5.4, 1 + (i % 3) * 1.5);
          group.add(g);
        }
        break;
      }
      case 'bats': {
        const m = std('#140a1e');
        for (let i = 0; i < 8; i++) {
          const b = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.1, 3), m);
          b.scale.set(2.2, 1, 0.6);
          b.position.set(-12 + i * 3.2, 9 + (i % 3), -10 - (i % 2) * 3);
          bobbers.push({ o: b, y: b.position.y, s: i });
          group.add(b);
        }
        break;
      }
      case 'moon': {
        const mm = glow('#fff2b0', 1.2);
        const moon = new THREE.Mesh(new THREE.SphereGeometry(3, 24, 16), mm);
        moon.position.set(12, 14, -26);
        group.add(moon);
        break;
      }
    }
  };
  for (const d of theme.decorations) add(d);

  return {
    group,
    twinkle,
    update(t: number) {
      twinkle.forEach((m, i) => (m.emissiveIntensity = 1.6 + 1.2 * (0.5 + 0.5 * Math.sin(t * 3 + i * 1.7))));
      for (const s of spinners) s.rotation.y = t * 0.8;
      for (const b of bobbers) {
        b.o.position.y = b.y + Math.sin(t * 1.4 + b.s) * 0.15;
        b.o.rotation.z = Math.sin(t * 2 + b.s) * 0.15;
      }
    },
  };
}

export function disposeTree(o: THREE.Object3D) {
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((mm) => {
      for (const v of Object.values(mm)) if (v instanceof THREE.Texture) v.dispose();
      mm.dispose();
    });
  });
}
