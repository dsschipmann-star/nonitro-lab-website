import * as THREE from "three";
import { modelUrl } from "./assets";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { gltfLoader } from "./loader";
import type { DeviceModel } from "./models";

/**
 * Vista explodida: ao abrir, a carcaça de cada aparelho se separa e as
 * peças internas (placa, bateria, ventoinhas…) aparecem entre as camadas.
 *
 * As carcaças vêm dos modelos reais, divididas aqui em pedaços. As peças
 * internas não existem nesses arquivos (são ocos): placa, componentes,
 * processador, ventoinha e dissipador vêm de /models/parts.glb, modelado
 * no Blender. Enquanto esse arquivo não chega (ou se falhar), cada peça
 * aparece na versão simples feita em código.
 */

export type ExplodePart = {
  obj: THREE.Object3D;
  base: THREE.Vector3;
  /** deslocamento, já no espaço do pai da peça */
  offset: THREE.Vector3;
  /** 0 a 0.35: quanto a peça espera antes de começar a se mover */
  delay: number;
  /** peça interna: só aparece com o aparelho aberto */
  inner: boolean;
  /** giro opcional ao abrir (ex.: o teclado do notebook sobe como um capô) */
  turn?: { axis: THREE.Vector3; angle: number; base: THREE.Quaternion };
};

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const smooth = (t: number) => t * t * (3 - 2 * t);

/* ------------------------------------------------------------------ */
/* Motor                                                               */
/* ------------------------------------------------------------------ */

/**
 * Registra uma peça móvel. `offset` é dado no espaço do aparelho
 * (model.group) e convertido para o espaço do pai da peça, que pode ter
 * escala e rotação próprias.
 */
export function addPart(
  model: DeviceModel,
  obj: THREE.Object3D,
  offset: THREE.Vector3,
  delay = 0,
  inner = false,
  turn?: { axis: THREE.Vector3; angle: number },
) {
  const parent = obj.parent;
  if (!parent) return;
  model.group.updateMatrixWorld(true);
  const rel = new THREE.Matrix4()
    .copy(model.group.matrixWorld)
    .invert()
    .multiply(parent.matrixWorld);
  const local = offset.clone().applyMatrix3(new THREE.Matrix3().setFromMatrix4(rel).invert());
  if (inner) obj.visible = false;
  (model.parts ??= []).push({
    obj,
    base: obj.position.clone(),
    offset: local,
    delay,
    inner,
    turn: turn && { ...turn, base: obj.quaternion.clone() },
  });
}

const quat = new THREE.Quaternion();

/** Aplica a abertura: 0 = fechado, 1 = totalmente aberto. */
export function applyExplode(model: DeviceModel, t: number) {
  if (!model.parts) return;
  for (const p of model.parts) {
    const k = smooth(THREE.MathUtils.clamp((t - p.delay) / 0.65, 0, 1));
    p.obj.position.copy(p.base).addScaledVector(p.offset, k);
    if (p.turn)
      p.obj.quaternion.copy(p.turn.base).multiply(quat.setFromAxisAngle(p.turn.axis, p.turn.angle * k));
    if (p.inner) p.obj.visible = t > 0.015;
  }
}

/** Faz `obj` girar em torno de um eixo próprio (Z por padrão) enquanto estiver visível. */
function addSpin(model: DeviceModel, obj: THREE.Object3D, speed = 9, axis: "y" | "z" = "z") {
  const prev = model.tick;
  model.tick = (dt) => {
    prev?.(dt);
    if (obj.parent?.visible !== false) obj.rotation[axis] += dt * speed;
  };
}

/**
 * Divide uma malha em várias, de acordo com o centro de cada triângulo.
 * Devolve uma malha por classe (ou null se a classe ficou vazia) e remove
 * a original.
 */
function splitMesh(
  mesh: THREE.Mesh,
  classes: number,
  classify: (centroid: THREE.Vector3) => number,
): (THREE.Mesh | null)[] {
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
  const pos = src.attributes.position;
  const groups = src.groups.length
    ? src.groups
    : [{ start: 0, count: pos.count, materialIndex: 0 }];
  const multi = Array.isArray(mesh.material);

  const tris: number[][] = Array.from({ length: classes }, () => []);
  const runs: { start: number; count: number; materialIndex: number }[][] = Array.from(
    { length: classes },
    () => [],
  );
  const c = new THREE.Vector3();
  for (const g of groups) {
    const before = tris.map((t) => t.length);
    for (let i = g.start; i < g.start + g.count; i += 3) {
      c.set(
        (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3,
        (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3,
        (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3,
      );
      tris[classify(c)].push(i);
    }
    tris.forEach((t, k) => {
      const n = t.length - before[k];
      if (n) runs[k].push({ start: before[k] * 3, count: n * 3, materialIndex: g.materialIndex ?? 0 });
    });
  }

  const out = tris.map((list, k) => {
    if (!list.length) return null;
    const geo = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(src.attributes)) {
      const size = attr.itemSize;
      const arr = new Float32Array(list.length * 3 * size);
      let o = 0;
      for (const i of list)
        for (let vtx = i; vtx < i + 3; vtx++)
          for (let comp = 0; comp < size; comp++) arr[o++] = attr.getComponent(vtx, comp);
      geo.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    if (multi) for (const r of runs[k]) geo.addGroup(r.start, r.count, r.materialIndex);
    const part = new THREE.Mesh(geo, mesh.material);
    part.name = `${mesh.name}#${k}`;
    part.position.copy(mesh.position);
    part.quaternion.copy(mesh.quaternion);
    part.scale.copy(mesh.scale);
    part.castShadow = part.receiveShadow = true;
    mesh.parent?.add(part);
    return part;
  });
  mesh.removeFromParent();
  mesh.geometry.dispose();
  if (src !== mesh.geometry) src.dispose();
  return out;
}

function meshesOf(root: THREE.Object3D) {
  const list: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !o.userData.noPick) list.push(o as THREE.Mesh);
  });
  return list;
}

function shadows(obj: THREE.Object3D) {
  obj.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
  });
}

/* ------------------------------------------------------------------ */
/* Kit de peças modeladas (parts.glb)                                  */
/* ------------------------------------------------------------------ */

export type Kit = {
  part: (name: string) => THREE.Object3D;
  material: (name: string) => THREE.MeshStandardMaterial;
};

let kitPromise: Promise<Kit | null> | undefined;

function loadKit() {
  return (kitPromise ??= gltfLoader()
    .loadAsync(modelUrl("parts"))
    .then(({ scene }): Kit => ({
      part: (name) => {
        const o = scene.getObjectByName(name);
        if (!o) throw new Error(`parts.glb: peça "${name}" não encontrada`);
        const copy = o.clone();
        copy.position.set(0, 0, 0);
        return copy;
      },
      material: (name) => {
        const mesh = scene.getObjectByName(name) as THREE.Mesh | undefined;
        if (!mesh?.isMesh) throw new Error(`parts.glb: material "${name}" não encontrado`);
        return mesh.material as THREE.MeshStandardMaterial;
      },
    }))
    .catch((err) => {
      console.warn("Peças 3D detalhadas indisponíveis, usando as simples.", err);
      return null;
    }));
}

/**
 * Devolve na hora um grupo com a peça simples e troca pelo modelo do kit
 * quando ele chega. O grupo é o mesmo antes e depois, então quem guardou
 * a referência (posição, giro, vista explodida) não percebe a troca.
 */
export function fromKit(simple: THREE.Object3D, build: (kit: Kit) => THREE.Object3D) {
  const holder = new THREE.Group();
  holder.add(simple);
  void loadKit().then((kit) => {
    if (!kit) return;
    let detailed: THREE.Object3D;
    try {
      detailed = build(kit);
    } catch (err) {
      console.warn(err);
      return;
    }
    holder.remove(simple);
    simple.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }
    });
    shadows(detailed);
    holder.add(detailed);
  });
  return holder;
}

/* ------------------------------------------------------------------ */
/* Peças internas                                                      */
/* ------------------------------------------------------------------ */

function tex(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function rng(seed: number) {
  let s = seed * 9301 + 49297;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const silver = () => new THREE.MeshStandardMaterial({ color: 0xc9ced8, metalness: 1, roughness: 0.28 });
const copper = () => new THREE.MeshStandardMaterial({ color: 0xd08a4e, metalness: 1, roughness: 0.3 });
const darkPlastic = () => new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.55, metalness: 0.2 });

const PCB_GREEN = "#0c6b47";
const BOARD_T = 0.035;

/** onde não pôr componentes: [x, y, raio] no plano da placa */
type Clear = [number, number, number];

/** área que um processador de lado `size` ocupa na placa */
const under = (x: number, y: number, size: number): Clear => [x, y, size * 1.05];

/**
 * Placa de circuito, fina no eixo Z. A textura (trilhas, vias, serigrafia,
 * relevo) foi assada no Blender; os componentes são malhas de verdade,
 * espalhadas na face +Z (ou na -Z com `back`), fora das áreas em `clear`.
 */
function pcb(
  w: number,
  h: number,
  seed: number,
  base = PCB_GREEN,
  trace = "#21a06c",
  { clear = [], back = false }: { clear?: Clear[]; back?: boolean } = {},
) {
  return fromKit(pcbSimple(w, h, seed, base, trace), (kit) => {
    const r = rng(seed + 101);
    const mat = kit.material(base === PCB_GREEN ? "pcb_green" : "pcb_dark").clone();
    // recorta um trecho da textura na proporção da placa, para nada esticar.
    // As texturas do arquivo têm a origem em cima: o V é invertido.
    const rx = Math.min(1, w / h);
    const ry = Math.min(1, h / w);
    const ox = r() * (1 - rx);
    const oy = r() * (1 - ry);
    for (const key of ["map", "normalMap", "aoMap", "roughnessMap", "metalnessMap"] as const) {
      const t = mat[key]?.clone();
      if (!t) continue;
      t.repeat.set(rx, -ry);
      t.offset.set(ox, oy + ry);
      mat[key] = t;
    }
    const board = new THREE.Group();
    board.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, BOARD_T), mat));

    // componentes: menores em placas pequenas, mais numerosos em placas grandes
    const k = THREE.MathUtils.clamp(Math.min(w, h) / 1.5, 0.42, 1);
    const amount = THREE.MathUtils.clamp((w * h) / 3, 0.2, 1.2);
    const taken: Clear[] = [...clear];
    const side = back ? -1 : 1;
    const put = (name: string, count: number, radius: number) => {
      const rad = radius * k;
      for (let i = 0; i < Math.round(count * amount); i++) {
        for (let attempt = 0; attempt < 24; attempt++) {
          const x = (r() - 0.5) * (w - 2 * rad - 0.06);
          const y = (r() - 0.5) * (h - 2 * rad - 0.06);
          if (taken.some(([tx, ty, tr]) => Math.hypot(x - tx, y - ty) < tr + rad)) continue;
          taken.push([x, y, rad]);
          const part = kit.part(name);
          part.scale.setScalar(k);
          part.position.set(x, y, (side * BOARD_T) / 2);
          part.rotation.set(back ? Math.PI : 0, 0, (Math.floor(r() * 4) * Math.PI) / 2);
          board.add(part);
          break;
        }
      }
    };
    // furos de fixação nos cantos
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const hx = sx * (w / 2 - 0.09 * k);
      const hy = sy * (h / 2 - 0.09 * k);
      const hole = kit.part("hole");
      hole.scale.setScalar(k);
      hole.position.set(hx, hy, (side * BOARD_T) / 2 - side * 0.018 * k);
      hole.rotation.x = back ? Math.PI : 0;
      board.add(hole);
      taken.push([hx, hy, 0.08 * k]);
    }
    put("ic_qfp", 2, 0.24);
    put("ic_bga", 2, 0.17);
    put("conn", 1, 0.2);
    put("inductor", 3, 0.11);
    put("cap_can", 4, 0.085);
    put("ic_soic", 4, 0.15);
    put("ic_sot", 7, 0.07);
    put("cap_smd", 22, 0.04);
    put("res_smd", 22, 0.04);
    return board;
  });
}

/** Versão simples da placa, desenhada em código. */
function pcbSimple(w: number, h: number, seed: number, base: string, trace: string) {
  const tw = 640;
  const th = Math.max(64, Math.round((640 * h) / w));
  const map = tex(tw, th, (ctx) => {
    const r = rng(seed);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, tw, th);
    // trilhas
    ctx.strokeStyle = trace;
    ctx.lineWidth = 2;
    for (let i = 0; i < 70; i++) {
      let x = r() * tw;
      let y = r() * th;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 3; s++) {
        if (r() > 0.5) x += (r() - 0.5) * 220;
        else y += (r() - 0.5) * 220;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // chips
    for (let i = 0; i < 16; i++) {
      const cw = 26 + r() * 70;
      const ch = 22 + r() * 60;
      const x = r() * (tw - cw);
      const y = r() * (th - ch);
      ctx.fillStyle = "#c9a646";
      ctx.fillRect(x - 3, y - 3, cw + 6, ch + 6);
      ctx.fillStyle = r() > 0.25 ? "#101318" : "#aab2bf";
      ctx.fillRect(x, y, cw, ch);
    }
    // contatos e capacitores
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = r() > 0.5 ? "#e3c15c" : "#d9dde4";
      ctx.fillRect(r() * tw, r() * th, 5 + r() * 6, 4 + r() * 4);
    }
    // furos de fixação
    ctx.fillStyle = "#d8c47a";
    for (const [fx, fy] of [
      [14, 14],
      [tw - 14, 14],
      [14, th - 14],
      [tw - 14, th - 14],
    ]) {
      ctx.beginPath();
      ctx.arc(fx, fy, 8, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  return new THREE.Mesh(
    new THREE.BoxGeometry(w, h, BOARD_T),
    new THREE.MeshStandardMaterial({ map, roughness: 0.55, metalness: 0.25 }),
  );
}

/** Processador: substrato com capacitores e tampa metálica. `size` = lado da tampa. */
function chip(size: number) {
  return fromKit(chipSimple(size), (kit) => {
    const cpu = kit.part("cpu");
    cpu.scale.setScalar(size);
    cpu.position.z = -0.015; // a base da peça simples é centrada na origem
    return cpu;
  });
}

function chipSimple(size: number) {
  const g = new THREE.Group();
  const baseM = new THREE.Mesh(new THREE.BoxGeometry(size * 1.35, size * 1.35, 0.03), darkPlastic());
  const lid = new THREE.Mesh(
    new THREE.BoxGeometry(size, size, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xe6ebf3, metalness: 1, roughness: 0.08 }),
  );
  lid.position.z = 0.03;
  g.add(baseM, lid);
  return g;
}

/** Bateria de polímero de lítio com placa de proteção e etiqueta nas duas faces. */
function battery(w: number, h: number, d = 0.08) {
  return fromKit(batterySimple(w, h, d), (kit) => {
    const g = new THREE.Group();
    const cell = kit.part("battery");
    cell.scale.set(w, h, d);
    g.add(cell);
    // a etiqueta foi desenhada para uma célula de 1,4 x 1,0: mantém a proporção do texto
    const k = Math.min(w / 1.4, h);
    for (const face of [1, -1]) {
      const label = kit.part("battery_label");
      label.scale.setScalar(k);
      label.rotation.y = face > 0 ? 0 : Math.PI;
      label.position.set(face * (-w / 2 + 0.7 * k), -0.05 * h, face * (d / 2 + 0.002));
      g.add(label);
    }
    return g;
  });
}

function batterySimple(w: number, h: number, d: number) {
  const map = tex(512, Math.round((512 * h) / w), (ctx, cw, ch) => {
    ctx.fillStyle = "#101216";
    ctx.fillRect(0, 0, cw, ch);
    ctx.strokeStyle = "#2a2e37";
    ctx.lineWidth = 6;
    ctx.strokeRect(14, 14, cw - 28, ch - 28);
    ctx.fillStyle = "#d5d9e0";
    ctx.font = `700 ${Math.round(cw * 0.085)}px system-ui, sans-serif`;
    ctx.fillText("Li-ion", cw * 0.1, ch * 0.3);
    ctx.font = `500 ${Math.round(cw * 0.045)}px system-ui, sans-serif`;
    ctx.fillStyle = "#8c93a0";
    ctx.fillText("3.87 V  ·  NONITRO LAB", cw * 0.1, ch * 0.3 + cw * 0.08);
    for (let i = 0; i < 4; i++) ctx.fillRect(cw * 0.1, ch * 0.62 + i * cw * 0.04, cw * (0.6 - i * 0.1), 5);
    ctx.fillStyle = "#4ade80";
    ctx.fillRect(cw * 0.1, ch * 0.88, cw * 0.5, 10);
  });
  return new THREE.Mesh(
    new RoundedBoxGeometry(w, h, d, 3, Math.min(d * 0.4, 0.03)),
    new THREE.MeshStandardMaterial({ map, roughness: 0.4, metalness: 0.35 }),
  );
}

/** Ventoinha de raio `r`, virada para +Z: moldura fixa e hélice que gira (userData.blades). */
function fan(r: number) {
  const simple = fanSimple(r);
  const kitPart = (name: string) => (kit: Kit) => {
    const o = kit.part(name);
    o.scale.setScalar(r);
    return o;
  };
  const g = new THREE.Group();
  const blades = fromKit(simple.userData.blades, kitPart("fan_blades"));
  g.add(fromKit(simple.userData.frame, kitPart("fan_frame")), blades);
  g.userData.blades = blades;
  return g;
}

function fanSimple(r: number) {
  const g = new THREE.Group();
  const frame = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, 0.16, 48, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x0d0f13, roughness: 0.5, side: THREE.DoubleSide }),
  );
  frame.rotation.x = Math.PI / 2;
  const blades = new THREE.Mesh(
    new THREE.CircleGeometry(r * 0.95, 48),
    new THREE.MeshStandardMaterial({
      map: tex(256, 256, (ctx, w) => {
        ctx.clearRect(0, 0, w, w);
        ctx.translate(w / 2, w / 2);
        ctx.fillStyle = "#1b1e26";
        for (let i = 0; i < 11; i++) {
          ctx.rotate((Math.PI * 2) / 11);
          ctx.beginPath();
          ctx.moveTo(w * 0.12, -w * 0.02);
          ctx.quadraticCurveTo(w * 0.3, -w * 0.2, w * 0.47, -w * 0.1);
          ctx.lineTo(w * 0.47, w * 0.02);
          ctx.quadraticCurveTo(w * 0.3, -w * 0.06, w * 0.12, w * 0.06);
          ctx.fill();
        }
        ctx.fillStyle = "#2a2e38";
        ctx.beginPath();
        ctx.arc(0, 0, w * 0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#3fa2ff";
        ctx.beginPath();
        ctx.arc(0, 0, w * 0.05, 0, Math.PI * 2);
        ctx.fill();
      }),
      transparent: true,
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      roughness: 0.5,
    }),
  );
  g.userData.frame = frame;
  g.userData.blades = blades;
  return g;
}

/** Dissipador de alumínio: base em -Z e aletas apontando para +Z. */
function heatsink(w: number, h: number, d: number) {
  return fromKit(heatsinkSimple(w, h, d), (kit) => {
    const fins = kit.part("heatsink");
    fins.scale.set(w, h, d);
    return fins;
  });
}

function heatsinkSimple(w: number, h: number, d: number) {
  const map = tex(256, 64, (ctx, cw, ch) => {
    ctx.fillStyle = "#6d7481";
    ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = "#dfe4ec";
    for (let x = 0; x < cw; x += 8) ctx.fillRect(x, 0, 4, ch);
  });
  return new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ map, metalness: 0.9, roughness: 0.35 }),
  );
}

function pipe(points: THREE.Vector3[], r = 0.035) {
  return new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 24, r, 8),
    copper(),
  );
}

/** Fonte: caixa de aço com grade de ventilação, etiqueta e parafusos na face +Z. */
function metalBox(w: number, h: number, d: number) {
  return fromKit(metalBoxSimple(w, h, d), (kit) => {
    const psu = kit.part("psu");
    psu.scale.set(w, h, d);
    return psu;
  });
}

function metalBoxSimple(w: number, h: number, d: number) {
  const map = tex(256, 256, (ctx, cw) => {
    ctx.fillStyle = "#aeb4bf";
    ctx.fillRect(0, 0, cw, cw);
    ctx.fillStyle = "#3a3f4a";
    for (let y = 150; y < cw - 16; y += 12)
      for (let x = 20; x < cw - 16; x += 12) {
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    ctx.strokeStyle = "#7d8490";
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, cw - 24, 110);
  });
  return new THREE.Mesh(
    new RoundedBoxGeometry(w, h, d, 2, 0.02),
    new THREE.MeshStandardMaterial({ map, metalness: 0.85, roughness: 0.4 }),
  );
}

/** Bobina de carregamento sem fio. */
function coil(r: number) {
  return fromKit(coilSimple(r), (kit) => {
    const c = kit.part("coil");
    c.scale.setScalar(r);
    return c;
  });
}

function coilSimple(r: number) {
  const g = new THREE.Group();
  for (let i = 0; i < 5; i++)
    g.add(new THREE.Mesh(new THREE.TorusGeometry(r - i * 0.06, 0.018, 8, 64), copper()));
  return g;
}

/** Módulo de câmeras: três lentes numa base. As lentes apontam para -Z. */
function cameraModule() {
  return fromKit(cameraModuleSimple(), (kit) => kit.part("camera"));
}

function cameraModuleSimple() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new RoundedBoxGeometry(0.86, 0.86, 0.06, 2, 0.02), darkPlastic()));
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x06080f, roughness: 0.05, metalness: 0.6, clearcoat: 1 });
  for (const [x, y] of [
    [0.19, 0.19],
    [0.19, -0.19],
    [-0.19, 0],
  ]) {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.2, 32), silver());
    body.rotation.x = Math.PI / 2;
    body.position.set(x, y, -0.1);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.12, 32), glass);
    lens.rotation.y = Math.PI;
    lens.position.set(x, y, -0.202);
    g.add(body, lens);
  }
  return g;
}

/** Motor de vibração (cilindro com contrapeso). */
function motor(r: number) {
  return fromKit(motorSimple(r), (kit) => {
    const m = kit.part("motor");
    m.scale.setScalar(r);
    return m;
  });
}

function motorSimple(r: number) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r, r * 1.1, 32), silver());
  body.rotation.x = Math.PI / 2;
  const weight = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.9, r * 0.9, r * 0.5, 32, 1, false, 0, Math.PI),
    darkPlastic(),
  );
  weight.rotation.x = Math.PI / 2;
  weight.position.z = r * 0.8;
  g.add(body, weight);
  return g;
}

/** Módulo do analógico: caixa do potenciômetro com a haste. */
function stickModule() {
  return fromKit(stickModuleSimple(), (kit) => kit.part("stick"));
}

/** Peça do kit com um bloco simples no lugar enquanto o arquivo carrega. */
function kitModule(name: string, w: number, h: number, d: number, material: THREE.Material) {
  return fromKit(new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, 0.02), material), (kit) => kit.part(name));
}

function stickModuleSimple() {
  const g = new THREE.Group();
  const box = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.46, 0.26, 2, 0.03), silver());
  const side = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.3, 0.2),
    new THREE.MeshStandardMaterial({ color: 0x1f6f8f, roughness: 0.5 }),
  );
  side.position.x = 0.27;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.3, 20), darkPlastic());
  stem.rotation.x = Math.PI / 2;
  stem.position.z = 0.26;
  g.add(box, side, stem);
  return g;
}

/* ------------------------------------------------------------------ */
/* Montagem por aparelho                                               */
/* ------------------------------------------------------------------ */

/** Console: as duas tampas brancas se afastam e mostram placa e ventilação. */
export function rigConsole(model: DeviceModel, obj: THREE.Object3D) {
  const plates = meshesOf(obj).find((m) => m.name.startsWith("Body1"));
  if (plates) {
    const [left, right] = splitMesh(plates, 2, (c) => (c.x > 0.06 ? 1 : 0));
    // cada tampa se solta e desliza de lado, deixando o interior à vista
    if (left) addPart(model, left, v(-0.45, 0, 2.3));
    if (right) addPart(model, right, v(0.45, 0, -2.3));
  }

  const inner = new THREE.Group();
  model.group.add(inner);

  // lado direito: placa principal com o processador
  const board = pcb(2.0, 1.9, 3, undefined, undefined, { clear: [under(0, 0.1, 0.46)] });
  const cpu = chip(0.46);
  cpu.position.set(0, 0.1, 0.03);
  board.add(cpu);
  board.rotation.y = Math.PI / 2;
  board.position.set(0.2, -0.6, 0);
  inner.add(board);
  addPart(model, board, v(0.85, 0, 0), 0.15, true);

  // dissipador com tubos de cobre descendo até o processador
  const cooler = new THREE.Group();
  cooler.add(heatsink(1.05, 0.95, 0.3));
  for (let i = 0; i < 3; i++) {
    const x = -0.25 + i * 0.25;
    cooler.add(
      pipe([v(x, -0.4, 0.1), v(x * 0.5 - 0.3, -1.0, 0.13), v(-0.55 + x * 0.4, -1.5, 0.06)]),
    );
  }
  cooler.rotation.y = Math.PI / 2;
  cooler.position.set(0.2, 1.0, -0.55);
  inner.add(cooler);
  addPart(model, cooler, v(0.95, 0, 0), 0.22, true);

  // ventoinha ao lado do dissipador
  const cooling = fan(0.5);
  cooling.rotation.y = Math.PI / 2;
  cooling.position.set(0.2, 1.0, 0.62);
  inner.add(cooling);
  addPart(model, cooling, v(0.95, 0, 0), 0.18, true);
  addSpin(model, cooling.userData.blades);

  // lado esquerdo: fonte

  const psu = metalBox(1.7, 1.05, 0.34);
  psu.rotation.y = -Math.PI / 2;
  psu.position.set(-0.15, -0.8, 0);
  inner.add(psu);
  addPart(model, psu, v(-0.85, 0, 0), 0.25, true);

  shadows(inner);
  model.anchors.metal.openPos = v(1.14, -0.5, 0);
  model.anchors.limpeza.openPos = v(1.25, 1.0, 0.62);
}

/**
 * Smartphone: tela para a frente, tampa traseira para trás e, no meio,
 * bateria, placa, câmeras e bobina. `lit` é a tela acesa sobreposta.
 */
export function rigPhone(model: DeviceModel, body: THREE.Object3D, lit?: THREE.Object3D) {
  // no arquivo, o eixo Z é a espessura: a tela fica em z < -0.43
  for (const mesh of meshesOf(body)) {
    const [screen, , back] = splitMesh(mesh, 3, (c) => (c.z < -0.43 ? 0 : c.z > 0 ? 2 : 1));
    if (screen) addPart(model, screen, v(0, 0, 1.1));
    if (back) addPart(model, back, v(0, 0, -1.9));
  }
  if (lit) addPart(model, lit, v(0, 0, 1.1));

  const inner = new THREE.Group();
  model.group.add(inner);
  const place = (o: THREE.Object3D, x: number, y: number, depth: number, delay: number) => {
    o.position.set(x, y, 0);
    inner.add(o);
    addPart(model, o, v(0, 0, depth), delay, true);
  };

  const power = battery(1.45, 1.7);
  place(power, 0, -0.35, -0.7, 0.15);

  const board = pcb(1.5, 0.95, 7, "#141a2a", "#3b4a78", {
    clear: [under(-0.3, 0, 0.3)],
    back: true,
  });
  const soc = chip(0.3);
  soc.rotation.y = Math.PI;
  soc.position.set(-0.3, 0, -0.03);
  board.add(soc);
  place(board, 0, 1.15, -0.7, 0.2);

  const bottom = new THREE.Group();
  // as faces detalhadas olham para trás, de onde o interior é visto
  const speaker = kitModule("speaker", 0.8, 0.4, 0.09, darkPlastic());
  speaker.rotation.y = Math.PI;
  speaker.position.x = -0.32;
  const taptic = kitModule("taptic", 0.52, 0.36, 0.09, silver());
  taptic.rotation.y = Math.PI;
  taptic.position.x = 0.44;
  bottom.add(speaker, taptic);
  place(bottom, 0, -1.55, -0.7, 0.25);

  place(cameraModule(), 0.32, 1.4, -1.3, 0.1);
  place(coil(0.56), 0, -0.35, -1.3, 0.1);

  shadows(inner);
  model.anchors.tela.openPos = v(0, 0.1, 1.18);
  model.anchors.bateria.openPos = v(0, -0.35, -0.78);
  model.anchors.camera.openPos = v(0.32, 1.4, -1.52);
  model.anchors.placa.openPos = v(-0.4, 1.15, -0.76);
}

/** Controle: frente, traseira e gatilhos se separam em torno da placa. */
export function rigController(model: DeviceModel, obj: THREE.Object3D) {
  const FRONT = 1.6;
  for (const mesh of meshesOf(obj)) {
    if (/Back_Baseq|Default_Material/.test(mesh.name)) addPart(model, mesh, v(0, 0, -1.4));
    else if (/Thumb_Top/.test(mesh.name)) addPart(model, mesh, v(0, 0, 0.95), 0.1);
    else if (/Trigger_Buttons/.test(mesh.name)) addPart(model, mesh, v(0, 0.55, 0), 0.05);
    else if (/_Port_/.test(mesh.name)) continue;
    else addPart(model, mesh, v(0, 0, FRONT));
  }

  const inner = new THREE.Group();
  model.group.add(inner);
  const place = (o: THREE.Object3D, p: THREE.Vector3, off: THREE.Vector3, delay: number) => {
    o.position.copy(p);
    inner.add(o);
    addPart(model, o, off, delay, true);
  };

  const board = pcb(2.4, 1.15, 11, undefined, undefined, { clear: [under(0, 0.1, 0.26)] });
  const mcu = chip(0.26);
  mcu.position.set(0, 0.1, 0.03);
  board.add(mcu);
  place(board, v(0, 0.3, 0), v(0, 0, 0.15), 0.15);
  place(battery(1.25, 0.78, 0.22), v(0, 0.25, -0.05), v(0, 0, -0.5), 0.2);
  for (const side of [1, -1]) {
    place(motor(0.27), v(side * 1.45, -0.8, 0), v(side * 0.15, -0.1, -0.3), 0.25);
    place(stickModule(), v(side * 0.82, -0.03, 0), v(0, 0, 0.42), 0.2);
  }

  shadows(inner);
  const a = model.anchors;
  a.analogico.openPos = v(a.analogico.pos.x, a.analogico.pos.y, 1.15);
  a.botoes.openPos = a.botoes.pos.clone().add(v(0, 0, FRONT));
  a.placa.openPos = v(0.7, 0.45, 0.22);
  a.bateria.openPos = v(0, 0.25, -0.66);
}

/**
 * PC: o arquivo já vem com um nó por peça (ver tools/blender/pc_prepare.py).
 * O vidro lateral sai para o lado e as peças saem atrás dele; o gabinete fica.
 * Deslocamentos no espaço do aparelho: vidro em +X, frente em -Z.
 */
const PC_MOVES: Record<string, [offset: THREE.Vector3, delay: number]> = {
  Glass_side: [v(1.9, 0, 0), 0],
  Board: [v(0.35, 0, 0), 0.05],
  Gpu: [v(1.05, -0.1, 0), 0.12],
  Ram: [v(1.35, 0.15, 0), 0.18],
  Aio: [v(0.4, 1.0, 0), 0.1],
  Grille_top: [v(0, 1.6, 0), 0],
  Glass_front: [v(0, 0, -1.4), 0],
  Fan_front_1: [v(0, 0, -0.8), 0.08],
  Fan_front_2: [v(0, 0, -0.8), 0.14],
  Fan_front_3: [v(0, 0, -0.8), 0.2],
  Fan_rear: [v(0, 0, 0.9), 0.1],
};

export function rigPC(model: DeviceModel, obj: THREE.Object3D) {
  model.openScale = 0.7;
  model.group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(model.group.matrixWorld).invert();
  const m = new THREE.Matrix4();
  /** centro da peça, no espaço do aparelho, já na posição aberta */
  const opened = (name: string) => {
    const part = obj.getObjectByName(name);
    const box = new THREE.Box3();
    for (const mesh of part ? meshesOf(part) : []) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(m.multiplyMatrices(inv, mesh.matrixWorld)));
    }
    return box.getCenter(new THREE.Vector3()).add(PC_MOVES[name][0]);
  };

  const a = model.anchors;
  a.montagem.openPos = opened("Board").add(v(0.2, -0.9, 0.3));
  a.limpeza.openPos = opened("Fan_front_1").add(v(0.55, 0, 0));
  a.upgrade.openPos = opened("Ram").add(v(0.12, 0, 0));

  for (const [name, [offset, delay]] of Object.entries(PC_MOVES)) {
    const part = obj.getObjectByName(name);
    if (part) addPart(model, part, offset, delay);
  }
  obj.traverse((o) => {
    const axis = /^Rotor_([yz])/.exec(o.name)?.[1] as "y" | "z" | undefined;
    if (axis) addSpin(model, o, 7, axis);
  });
}

/**
 * Notebook: o teclado sobe como um capô, girando pela dobradiça, e mostra
 * placa, ventoinhas, bateria e memórias. `deck` tem a origem na dobradiça;
 * `reach` é a distância da dobradiça ao centro do teclado.
 */
export function rigNotebook(
  model: DeviceModel,
  group: THREE.Group,
  deck: THREE.Object3D,
  deckY: number,
  scale: number,
  reach: number,
) {
  const ANGLE = -0.95;
  const LIFT = 0.12;
  addPart(model, deck, v(0, LIFT, 0), 0, false, { axis: v(1, 0, 0), angle: ANGLE });

  const inner = new THREE.Group();
  group.add(inner);
  const lay = (o: THREE.Object3D, x: number, z: number, rise: number, delay: number) => {
    o.rotation.x = -Math.PI / 2;
    o.position.set(x, deckY - 0.06, z);
    inner.add(o);
    addPart(model, o, v(0, rise, 0), delay, true);
  };

  const board = pcb(2.3, 1.3, 5, undefined, undefined, {
    clear: [under(-0.35, 0.1, 0.34), under(0.5, 0.05, 0.4)],
  });
  const cpu = chip(0.34);
  cpu.position.set(-0.35, 0.1, 0.03);
  const gpu = chip(0.4);
  gpu.position.set(0.5, 0.05, 0.03);
  board.add(cpu, gpu);
  lay(board, 0, -0.6, 0.3, 0.12);

  for (const side of [1, -1]) {
    const f = fan(0.46);
    lay(f, side * 1.72, -0.72, 0.32, 0.18);
    addSpin(model, f.userData.blades);
  }
  lay(battery(3.3, 0.85, 0.1), 0, 0.85, 0.25, 0.1);
  // tubos de calor: do processador e da placa de vídeo até as aletas de cada ventoinha
  const pipes = new THREE.Group();
  pipes.add(
    pipe([v(-0.35, 0.1, 0.1), v(-0.8, 0.42, 0.1), v(-1.25, 0.5, 0.08)], 0.03),
    pipe([v(0.5, 0.05, 0.1), v(0.9, 0.42, 0.1), v(1.25, 0.5, 0.08)], 0.03),
    pipe([v(-0.35, 0.16, 0.1), v(0.1, 0.52, 0.1), v(1.25, 0.58, 0.08)], 0.026),
  );
  for (const side of [1, -1]) {
    const fins = heatsink(0.2, 0.5, 0.1);
    fins.rotation.z = Math.PI / 2;
    fins.position.set(side * 1.2, 0.54, 0.08);
    pipes.add(fins);
  }
  board.add(pipes);

  lay(kitModule("ram", 0.95, 0.3, 0.02, darkPlastic()), 1.55, 0.14, 0.5, 0.25);
  lay(kitModule("ram", 0.95, 0.3, 0.02, darkPlastic()), 1.55, -0.24, 0.42, 0.25);
  lay(kitModule("ssd", 0.8, 0.24, 0.02, darkPlastic()), -1.6, 0.1, 0.46, 0.25);

  shadows(inner);
  const a = model.anchors;
  // centro do teclado depois do giro em torno da dobradiça
  a.teclado.openPos = v(
    0,
    deck.position.y + LIFT - reach * Math.sin(ANGLE),
    deck.position.z + reach * Math.cos(ANGLE),
  ).multiplyScalar(scale);
  a.termica.openPos = v(-1.72, deckY + 0.42, -0.72).multiplyScalar(scale);
  a.upgrade.openPos = v(1.55, deckY + 0.6, 0.14).multiplyScalar(scale);
}
