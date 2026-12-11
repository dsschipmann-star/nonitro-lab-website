import * as THREE from "three";
import { modelUrl } from "./assets";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { gltfLoader } from "./loader";
import {
  fromKit,
  rigConsole,
  rigController,
  rigNotebook,
  rigPC,
  rigPhone,
  type ExplodePart,
  type Kit,
} from "./explode";

/**
 * Modelos procedurais (só código, sem arquivos de arte) dos três aparelhos
 * do hero. Cada fábrica devolve:
 *   • group      — a malha pronta para a cena
 *   • anchors    — onde fica cada ponto clicável e para que lado ele aponta
 *   • highlights — o realce que acende quando o ponto está ativo
 *
 * Unidades livres: cada aparelho tem ~4 de altura/largura, centrado na origem.
 * São representações estilizadas, sem logotipos de fabricantes.
 */

export type Anchor = {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  /** também vale para o lado espelhado em X (ex.: as duas tampas do console) */
  mirrorX?: boolean;
  /** onde o ponto fica com o aparelho aberto (acompanha a peça interna) */
  openPos?: THREE.Vector3;
};

export type DeviceModel = {
  group: THREE.Group;
  anchors: Record<string, Anchor>;
  highlights: Record<string, THREE.Object3D>;
  floorY: number;
  glow: number;
  /** material da tela, reaproveitado quando o modelo detalhado entra */
  screenMaterial?: THREE.Material;
  /** animação própria do modelo (ex.: ventoinhas girando) */
  tick?: (dt: number) => void;
  /** peças que se movem na vista explodida (ver explode.ts) */
  parts?: ExplodePart[];
  /** quanto o aparelho encolhe ao abrir, para caber no palco (padrão 0.84) */
  openScale?: number;
};

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/* ------------------------------------------------------------------ */
/* Utilitários                                                         */
/* ------------------------------------------------------------------ */

function canvasTexture(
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

function roundedShape(w: number, h: number, r: number) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** Placa de cantos arredondados com borda chanfrada; espessura no eixo Z. */
function slab(w: number, h: number, d: number, r: number, bevel = 0.03) {
  const g = new THREE.ExtrudeGeometry(
    roundedShape(w - bevel * 2, h - bevel * 2, Math.max(0.01, r - bevel)),
    {
      depth: d - bevel * 2,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 4,
      curveSegments: 18,
    },
  );
  g.center();
  return g;
}

/** Face plana de cantos arredondados com UV 0–1 (para telas e tampas). */
function roundedFace(w: number, h: number, r: number) {
  const g = new THREE.ShapeGeometry(roundedShape(w, h, r), 18);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  }
  return g;
}

/**
 * Chapa densa de cantos arredondados que pode ser curvada (tampas do
 * console). `bend(u, v)` recebe coordenadas de -1 a 1 e devolve o
 * deslocamento em Z.
 */
function bentPlate(
  w: number,
  h: number,
  t: number,
  rTop: number,
  rBottom: number,
  bend: (u: number, v: number) => number,
) {
  const g = new THREE.BoxGeometry(w, h, t, 40, 60, 1);
  const pos = g.attributes.position;
  const hw = w / 2;
  const hh = h / 2;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    const r = y > 0 ? rTop : rBottom;
    const cx = THREE.MathUtils.clamp(x, -(hw - r), hw - r);
    const cy = THREE.MathUtils.clamp(y, -(hh - r), hh - r);
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.hypot(dx, dy);
    if (len > r) {
      x = cx + (dx / len) * r;
      y = cy + (dy / len) * r;
    }
    pos.setXYZ(i, x, y, pos.getZ(i) + bend(x / hw, y / hh));
  }
  g.computeVertexNormals();
  return g;
}

/** Realce luminoso (aditivo) que só aparece quando o ponto está ativo. */
function glowDecal(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
) {
  const ratio = w / h;
  const tw = ratio >= 1 ? 512 : Math.round(512 * ratio);
  const th = ratio >= 1 ? Math.round(512 / ratio) : 512;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({
      map: canvasTexture(tw, th, draw),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    }),
  );
  m.userData.noPick = true;
  m.visible = false;
  m.renderOrder = 5;
  return m;
}

const frameDraw =
  (color: string, radius = 0.12) =>
  (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    const pad = Math.min(w, h) * 0.08;
    ctx.shadowColor = color;
    ctx.shadowBlur = pad * 1.4;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(4, pad * 0.45);
    ctx.fillStyle = color.replace(")", ", 0.12)").replace("rgb(", "rgba(");
    ctx.beginPath();
    ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, Math.min(w, h) * radius);
    ctx.fill();
    ctx.stroke();
    ctx.stroke();
  };

const BLUE = "rgb(96, 190, 255)";
const AMBER = "rgb(255, 205, 90)";
const GREEN = "rgb(74, 222, 128)";
const VIOLET = "rgb(170, 130, 255)";

let haloTexture: THREE.Texture | undefined;

/** Clarão suave de uma luz acesa (LED, barra de luz): sempre de frente para a câmera. */
function halo(color: number, opacity = 0.6, additive = true) {
  haloTexture ??= canvasTexture(128, 128, (ctx, w) => {
    const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.25, "rgba(255,255,255,0.45)");
    g.addColorStop(0.6, "rgba(255,255,255,0.1)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, w);
  });
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: haloTexture,
      color,
      opacity,
      transparent: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  sprite.userData.noPick = true;
  sprite.raycast = () => {};
  sprite.renderOrder = 3;
  return sprite;
}

/** Caixa de `obj` medida no espaço de `root` (não muda com o giro do palco). */
function boxIn(root: THREE.Object3D, obj: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const box = new THREE.Box3();
  const one = new THREE.Box3();
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.computeBoundingBox();
    one.copy(mesh.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
    box.union(one);
  });
  return box;
}

/**
 * Prende `child` em `parent` (para acompanhar a peça na vista explodida),
 * com posição e tamanho dados no espaço de `root`.
 */
function attachIn(root: THREE.Object3D, parent: THREE.Object3D, child: THREE.Object3D, pos: THREE.Vector3) {
  root.updateMatrixWorld(true);
  const rel = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(parent.matrixWorld);
  child.scale.multiplyScalar(1 / rel.getMaxScaleOnAxis());
  child.position.copy(pos).applyMatrix4(rel.invert());
  parent.add(child);
}

/** Põe `child`, montado no espaço de `root`, como filho de `parent`, sem sair do lugar. */
function adoptIn(root: THREE.Object3D, parent: THREE.Object3D, child: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const rel = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(parent.matrixWorld);
  child.updateMatrix();
  child.matrix.premultiply(rel.invert());
  child.matrix.decompose(child.position, child.quaternion, child.scale);
  parent.add(child);
}

/** Estica a malha em torno do próprio centro, no eixo que corresponde ao X de `root`. */
function widen(root: THREE.Object3D, mesh: THREE.Mesh, factor: number) {
  root.updateMatrixWorld(true);
  const rel = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(mesh.matrixWorld);
  const e = rel.elements; // a linha 0 diz quanto cada eixo local contribui para o X de root
  const axis = [Math.abs(e[0]), Math.abs(e[4]), Math.abs(e[8])];
  const i = axis.indexOf(Math.max(...axis));
  mesh.geometry.computeBoundingBox();
  const c = mesh.geometry.boundingBox!.getCenter(new THREE.Vector3());
  const k = v(1, 1, 1).setComponent(i, factor);
  mesh.geometry.translate(-c.x, -c.y, -c.z).scale(k.x, k.y, k.z).translate(c.x, c.y, c.z);
}

function finish(group: THREE.Group) {
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !o.userData.noPick) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
}

/* ------------------------------------------------------------------ */
/* Console (PlayStation 5)                                             */
/* ------------------------------------------------------------------ */

function createConsole(): DeviceModel {
  const group = new THREE.Group();
  const highlights: Record<string, THREE.Object3D> = {};

  const white = new THREE.MeshPhysicalMaterial({
    color: 0xe4e6ea,
    roughness: 0.46,
    clearcoat: 0.5,
    clearcoatRoughness: 0.35,
  });
  const gloss = new THREE.MeshPhysicalMaterial({
    color: 0x06070a,
    roughness: 0.16,
    metalness: 0.35,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
  const matte = new THREE.MeshStandardMaterial({ color: 0x0c0d11, roughness: 0.75 });
  const hole = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.9 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xb9bec8, metalness: 1, roughness: 0.3 });
  const led = new THREE.MeshBasicMaterial({ color: 0x7cc8ff, toneMapped: false });

  // corpo central
  const core = new THREE.Mesh(new RoundedBoxGeometry(0.6, 3.5, 2.3, 5, 0.07), gloss);
  group.add(core);

  // tampas brancas, curvadas: abrem no topo e abraçam o corpo nas bordas
  const plateGeo = bentPlate(2.56, 3.92, 0.07, 0.6, 0.24, (u, vv) => {
    const top = Math.max(0, vv);
    const bottom = Math.min(0, vv);
    return 0.15 * top * top + 0.05 * bottom * bottom - 0.05 * u * u;
  });
  for (const side of [1, -1]) {
    const plate = new THREE.Mesh(plateGeo, white);
    plate.rotation.y = (side * Math.PI) / 2;
    plate.position.set(side * 0.37, 0.1, 0);
    group.add(plate);
  }

  // filetes de luz entre a tampa e o corpo
  for (const side of [1, -1]) {
    for (const z of [1.13, -1.13]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.025, 2.1, 0.025), led);
      strip.position.set(side * 0.315, 0.62, z);
      strip.userData.noPick = true;
      group.add(strip);
    }
  }

  // respiros no topo
  const ventTex = canvasTexture(64, 256, (ctx, w, h) => {
    ctx.fillStyle = "#050608";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#23262e";
    for (let y = 4; y < h; y += 10) ctx.fillRect(6, y, w - 12, 4);
  });
  const topVent = new THREE.Mesh(
    new THREE.PlaneGeometry(0.46, 2.1),
    new THREE.MeshStandardMaterial({ map: ventTex, roughness: 0.8 }),
  );
  topVent.rotation.x = -Math.PI / 2;
  topVent.position.y = 1.752;
  group.add(topVent);

  // frente: leitor, USBs e botão de ligar
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };
  add(new THREE.BoxGeometry(0.035, 1.25, 0.02), hole, -0.12, -0.15, 1.152);
  add(new THREE.BoxGeometry(0.2, 0.085, 0.02), metal, 0.02, 0.78, 1.15);
  add(new THREE.BoxGeometry(0.16, 0.05, 0.03), hole, 0.02, 0.78, 1.152);
  add(new THREE.BoxGeometry(0.13, 0.06, 0.03), hole, 0.02, 0.58, 1.152);
  const power = add(new THREE.CylinderGeometry(0.065, 0.065, 0.03, 24), metal, 0.02, -1.2, 1.152);
  power.rotation.x = Math.PI / 2;

  // traseira: grade de ventilação e portas
  const backTex = canvasTexture(128, 512, (ctx, w, h) => {
    ctx.fillStyle = "#07080b";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#2a2d36";
    for (let y = 8; y < h; y += 12)
      for (let x = 8 + ((y / 12) % 2) * 6; x < w - 4; x += 12) {
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
  });
  const backVent = new THREE.Mesh(
    new THREE.PlaneGeometry(0.46, 2.0),
    new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.85 }),
  );
  backVent.rotation.y = Math.PI;
  backVent.position.set(0, 0.55, -1.152);
  group.add(backVent);
  add(new THREE.BoxGeometry(0.32, 0.15, 0.02), metal, 0, -0.78, -1.15);
  add(new THREE.BoxGeometry(0.26, 0.09, 0.03), hole, 0, -0.78, -1.152);
  add(new THREE.BoxGeometry(0.17, 0.15, 0.03), hole, -0.13, -1.05, -1.152);
  add(new THREE.BoxGeometry(0.17, 0.08, 0.03), hole, 0.13, -1.05, -1.152);
  add(new THREE.BoxGeometry(0.28, 0.15, 0.03), hole, 0, -1.33, -1.152);

  // base
  const stand = add(new THREE.CylinderGeometry(0.95, 1.0, 0.07, 64), matte, 0, -1.79, 0);
  stand.userData.noPick = true;
  const ring = add(new THREE.TorusGeometry(0.96, 0.012, 8, 64), metal, 0, -1.755, 0);
  ring.rotation.x = Math.PI / 2;
  ring.userData.noPick = true;

  // realces
  const chip = glowDecal(1.15, 1.15, (ctx, w, h) => {
    frameDraw(BLUE, 0.1)(ctx, w, h);
    const g = ctx.createLinearGradient(w * 0.3, h * 0.3, w * 0.7, h * 0.7);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.5, "#8fa3bd");
    g.addColorStop(1, "#e8eef7");
    ctx.shadowBlur = 30;
    ctx.shadowColor = "#ffffff";
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(w * 0.3, h * 0.3, w * 0.4, h * 0.4, 14);
    ctx.fill();
  });
  chip.rotation.y = Math.PI / 2;
  chip.position.set(0.43, -0.2, 0);
  group.add(chip);
  highlights.metal = chip;

  const fan = glowDecal(1.25, 1.25, (ctx, w, h) => {
    ctx.translate(w / 2, h / 2);
    ctx.strokeStyle = VIOLET;
    ctx.shadowColor = VIOLET;
    ctx.shadowBlur = 26;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.42, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 7;
    for (let i = 0; i < 9; i++) {
      ctx.rotate((Math.PI * 2) / 9);
      ctx.beginPath();
      ctx.moveTo(w * 0.08, 0);
      ctx.quadraticCurveTo(w * 0.25, -h * 0.14, w * 0.39, -h * 0.04);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.08, 0, Math.PI * 2);
    ctx.stroke();
  });
  fan.rotation.y = Math.PI / 2;
  fan.position.set(0.5, 1.15, 0.15);
  group.add(fan);
  highlights.limpeza = fan;

  const hdmi = glowDecal(0.62, 0.42, frameDraw(AMBER, 0.2));
  hdmi.rotation.y = Math.PI;
  hdmi.position.set(0, -0.78, -1.19);
  group.add(hdmi);
  highlights.hdmi = hdmi;

  const boot = glowDecal(0.5, 0.5, frameDraw(BLUE, 0.5));
  boot.position.set(0.02, -1.2, 1.19);
  group.add(boot);
  highlights.boot = boot;

  finish(group);
  return {
    group,
    highlights,
    floorY: -1.83,
    glow: 0x168bff,
    anchors: {
      metal: { pos: v(0.47, -0.2, 0), normal: v(1, 0, 0), mirrorX: true },
      limpeza: { pos: v(0.54, 1.15, 0.15), normal: v(1, 0, 0), mirrorX: true },
      hdmi: { pos: v(0, -0.78, -1.2), normal: v(0, 0, -1) },
      boot: { pos: v(0.02, -1.2, 1.2), normal: v(0, 0, 1) },
    },
  };
}

/**
 * Troca o console procedural pelo modelo detalhado em /models/ps5.glb
 * (enviado pelo cliente). O procedural continua como reserva enquanto o
 * arquivo carrega ou se ele falhar. Os pontos clicáveis são reencaixados
 * na superfície do modelo novo por raio.
 */
export async function upgradeConsole(model: DeviceModel) {
  // ps5.glb é o ps5.obj original com sombra de contato (AO) assada no Blender
  const obj = (await gltfLoader().loadAsync(modelUrl("ps5"))).scene;

  const materials: Record<string, THREE.Material> = {
    "Plastic_-_Textured_-_Regular": new THREE.MeshPhysicalMaterial({
      color: 0xe6e8ec,
      roughness: 0.48,
      clearcoat: 0.45,
      clearcoatRoughness: 0.4,
    }),
    "Plastic_-_Translucent_Glossy_(Gray)": new THREE.MeshPhysicalMaterial({
      color: 0x050609,
      roughness: 0.14,
      metalness: 0.35,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
    }),
    "Plastic_-_Translucent_Matte_(Gray)": new THREE.MeshStandardMaterial({
      color: 0x0b0c10,
      roughness: 0.7,
    }),
    "Plastic_-_Translucent_Matte_(Gray)_1": new THREE.MeshStandardMaterial({
      color: 0x0d0e13,
      roughness: 0.6,
    }),
    "Plastic_-_Translucent_Glossy_(Blue)": new THREE.MeshBasicMaterial({
      color: CONSOLE_LIGHT,
      toneMapped: false,
    }),
    "Steel_-_Satin": new THREE.MeshStandardMaterial({
      color: 0xb9bec8,
      metalness: 1,
      roughness: 0.3,
    }),
    "Glass_-_Heavy_Color": new THREE.MeshPhysicalMaterial({
      color: 0x111319,
      roughness: 0.05,
      metalness: 0.5,
      clearcoat: 1,
    }),
  };
  const fallback = materials["Plastic_-_Translucent_Matte_(Gray)"];
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const old = mesh.material as THREE.MeshStandardMaterial;
    const next = materials[old.name] ?? fallback;
    // a sombra assada vem no material do arquivo: passa para o nosso
    if (old.aoMap && "aoMap" in next && !(next as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
      (next as THREE.MeshStandardMaterial).aoMap = old.aoMap;
    }
    mesh.material = next;
  });

  // o arquivo tem ~1,95 de altura com a base em y = 0
  obj.scale.setScalar(2);
  obj.position.y = -1.9;
  obj.updateMatrixWorld(true);

  // âncoras nas peças do modelo novo
  const wanted: Record<string, Anchor> = {
    metal: { pos: v(0, -0.25, 0), normal: v(1, 0, 0), mirrorX: true },
    limpeza: { pos: v(0, 1.1, 0.1), normal: v(1, 0, 0), mirrorX: true },
    hdmi: { pos: v(0, -0.95, 0), normal: v(0, 0, -1) },
    boot: { pos: v(0, -1.38, 0), normal: v(0, 0, 1) },
  };
  swapIn(model, obj, wanted);
  model.floorY = -2.05;
  lightConsole(model, obj);
  rigConsole(model, obj);
}

const CONSOLE_LIGHT = 0x9fd4ff;
const LAMP = 1.2;

/**
 * Console ligado: a faixa de luz entre as tampas acende, ganha um clarão
 * ao longo do comprimento e respira devagar, como no aparelho em repouso.
 */
function lightConsole(model: DeviceModel, obj: THREE.Object3D) {
  const strip = obj.getObjectByName("Lightbar") as THREE.Mesh | undefined;
  if (!strip?.isMesh) return;
  model.group.updateMatrixWorld(true);
  const rel = new THREE.Matrix4()
    .copy(model.group.matrixWorld)
    .invert()
    .multiply(strip.matrixWorld);

  // pontos ao longo da faixa, de cada lado: média dos vértices por faixa de altura
  const BANDS = 9;
  const pos = strip.geometry.attributes.position;
  const p = new THREE.Vector3();
  const box = boxIn(model.group, strip);
  const sums = Array.from({ length: BANDS * 2 }, () => ({ at: v(0, 0, 0), n: 0 }));
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(rel);
    const band = Math.min(BANDS - 1, Math.floor(((p.y - box.min.y) / (box.max.y - box.min.y)) * BANDS));
    const slot = sums[band * 2 + (p.x > 0 ? 1 : 0)];
    slot.at.add(p);
    slot.n++;
  }
  const glows: THREE.Sprite[] = [];
  const lamps: THREE.PointLight[] = [];
  sums.forEach((slot, i) => {
    if (!slot.n) return;
    const at = slot.at.multiplyScalar(1 / slot.n);
    const glow = halo(0x3f9bff, 0.32);
    glow.scale.set(0.42, 0.46, 1);
    attachIn(model.group, strip, glow, at);
    glows.push(glow);
    // luz de verdade em dois pontos de cada lado: tinge de azul o vão entre as tampas
    const band = Math.floor(i / 2);
    if (band !== 2 && band !== 6) return;
    const lamp = new THREE.PointLight(0x5aaaff, LAMP, 1.5, 2);
    attachIn(model.group, strip, lamp, at.clone().setX(at.x * 1.25));
    lamps.push(lamp);
  });

  const material = strip.material as THREE.MeshBasicMaterial;
  const base = new THREE.Color(CONSOLE_LIGHT);
  let t = 0;
  const prev = model.tick;
  model.tick = (dt) => {
    prev?.(dt);
    t += dt;
    const k = 0.8 + 0.2 * Math.sin(t * 1.3);
    material.color.copy(base).multiplyScalar(1.7 * k);
    for (const glow of glows) glow.material.opacity = 0.32 * k;
    for (const lamp of lamps) lamp.intensity = LAMP * k;
  };
}

/**
 * Coloca `obj` no lugar da malha procedural de `model`, encaixando cada
 * âncora (e o realce dela) na superfície real do modelo novo: um raio parte
 * de fora, na direção contrária à normal, e para onde bater.
 * `centered` lista realces que cobrem a face inteira e por isso só andam
 * no eixo da normal.
 */
function swapIn(
  model: DeviceModel,
  obj: THREE.Object3D,
  wanted: Record<string, Anchor>,
  centered: string[] = [],
) {
  obj.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  for (const [id, a] of Object.entries(wanted)) {
    ray.set(a.pos.clone().addScaledVector(a.normal, 5), a.normal.clone().negate());
    const hit = ray.intersectObject(obj, true)[0];
    if (hit) a.pos.copy(hit.point);
    const glow = model.highlights[id];
    if (!glow) continue;
    if (centered.includes(id)) {
      const along = a.pos.dot(a.normal) + 0.035;
      glow.position.set(a.normal.x * along, a.normal.y * along, a.normal.z * along);
    } else {
      glow.position.copy(a.pos).addScaledVector(a.normal, 0.035);
    }
  }

  const keep = new Set(Object.values(model.highlights));
  for (const child of [...model.group.children]) {
    if (keep.has(child)) continue;
    model.group.remove(child);
    child.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
  }
  model.group.add(obj);
  model.anchors = wanted;
  model.parts = [];
  finish(model.group);
}

/**
 * Troca o celular procedural pelo modelo em /models/iphone.glb:
 * "iPhone 18 Pro Max - High Quality 3D Model", de Pro Animator
 * (sketchfab.com/Riju.mandal), licença CC BY 4.0. Crédito em public/models/CREDITS.txt.
 */
export async function upgradePhone(model: DeviceModel) {
  const gltf = await gltfLoader().loadAsync(modelUrl("iphone"));
  const scene = gltf.scene;
  scene.getObjectByName("Plane_1")?.removeFromParent(); // chão do arquivo original
  const tilted = scene.getObjectByName("Object_7_0");
  if (tilted) tilted.quaternion.identity(); // o arquivo vem levemente inclinado
  scene.updateMatrixWorld(true);

  // centraliza, põe na altura padrão (3,98) e vira a tela para a frente
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  scene.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-1);
  const holder = new THREE.Group();
  holder.add(scene);
  holder.scale.setScalar(3.98 / size.y);

  const found: THREE.Mesh[] = [];
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && (mesh.material as THREE.Material).name === "Material.001") found.push(mesh);
  });
  const glass = found[0];

  // a carcaça original é um vinho quase preto, que some no fundo escuro do
  // site: clareia só as peças coloridas, mantendo o tom
  scene.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (mat && /^17ProMax_color/.test(mat.name) && !mat.userData.lifted) {
      mat.color.multiplyScalar(2.6);
      mat.userData.lifted = true;
    }
  });
  const glassBox = new THREE.Box3();
  const measure = () => {
    holder.updateMatrixWorld(true);
    if (glass) glassBox.setFromObject(glass);
  };
  measure();
  if (glass && glassBox.getCenter(new THREE.Vector3()).z < 0) {
    holder.rotation.y = Math.PI;
    measure();
  }

  // o modelo vem com a tela apagada: acende com o nosso papel de parede
  if (glass && model.screenMaterial) {
    const g = glassBox.getSize(new THREE.Vector3());
    const c = glassBox.getCenter(new THREE.Vector3());
    const lit = new THREE.Mesh(
      roundedFace(g.x * 0.975, g.y * 0.987, g.x * 0.13),
      model.screenMaterial,
    );
    lit.position.set(c.x, c.y, glassBox.max.z + 0.004);
    const wrap = new THREE.Group();
    wrap.add(holder, lit);
    return finishPhone(model, wrap, holder, lit);
  }
  finishPhone(model, holder, holder);
}

function finishPhone(
  model: DeviceModel,
  obj: THREE.Object3D,
  body: THREE.Object3D,
  lit?: THREE.Object3D,
) {
  swapIn(
    model,
    obj,
    {
      tela: { pos: v(0, 0.1, 0), normal: v(0, 0, 1) },
      bateria: { pos: v(0, -0.7, 0), normal: v(0, 0, -1) },
      conector: { pos: v(0, 0, 0), normal: v(0, -1, 0) },
      camera: { pos: v(0.32, 1.42, 0), normal: v(0, 0, -1) },
      placa: { pos: v(-0.5, 0.2, 0), normal: v(0, 0, -1) },
    },
    ["tela"],
  );
  rigPhone(model, body, lit);
}

/* ------------------------------------------------------------------ */
/* Smartphone (iPhone)                                                 */
/* ------------------------------------------------------------------ */

function createPhone(): DeviceModel {
  const group = new THREE.Group();
  const highlights: Record<string, THREE.Object3D> = {};
  const W = 1.92;
  const H = 3.98;
  const D = 0.2;

  const titanium = new THREE.MeshPhysicalMaterial({
    color: 0x9a9da4,
    metalness: 1,
    roughness: 0.32,
    clearcoat: 0.3,
  });
  const backGlass = new THREE.MeshPhysicalMaterial({
    color: 0x3a3e48,
    roughness: 0.5,
    metalness: 0.35,
    clearcoat: 0.6,
    clearcoatRoughness: 0.5,
  });
  const hole = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.9 });

  group.add(new THREE.Mesh(slab(W, H, D, 0.4, 0.045), titanium));

  // tela
  const screenTex = canvasTexture(512, 1060, (ctx, w, h) => {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    const m = 14;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(m, m, w - m * 2, h - m * 2, 78);
    ctx.clip();
    ctx.fillStyle = "#1e1b4b";
    ctx.fillRect(0, 0, w, h);
    const blob = (x: number, y: number, r: number, c: string) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, c);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    };
    blob(w * 0.2, h * 0.14, w * 0.75, "#fb923c");
    blob(w * 0.9, h * 0.38, w * 0.8, "#ec4899");
    blob(w * 0.35, h * 0.86, w * 0.9, "#3b82f6");
    ctx.restore();
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.roundRect(w / 2 - 78, 40, 156, 44, 22);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    ctx.textAlign = "center";
    ctx.font = "600 150px system-ui, sans-serif";
    ctx.fillText("9:41", w / 2, 300);
    ctx.font = "500 26px system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.fillText("N O N I T R O   L A B", w / 2, 350);
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.beginPath();
    ctx.roundRect(w / 2 - 90, h - 46, 180, 9, 5);
    ctx.fill();
  });
  const screen = new THREE.Mesh(
    roundedFace(W - 0.1, H - 0.1, 0.36),
    new THREE.MeshPhysicalMaterial({
      color: 0x000000,
      emissive: 0xffffff,
      emissiveMap: screenTex,
      emissiveIntensity: 0.95,
      roughness: 0.06,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
    }),
  );
  screen.position.z = D / 2 + 0.002;
  group.add(screen);

  // traseira
  const back = new THREE.Mesh(roundedFace(W - 0.1, H - 0.1, 0.36), backGlass);
  back.rotation.y = Math.PI;
  back.position.z = -D / 2 - 0.002;
  group.add(back);

  // conjunto de câmeras (canto superior esquerdo de quem olha por trás)
  const cam = new THREE.Group();
  cam.position.set(0.42, 1.42, -D / 2 - 0.035);
  const island = new THREE.Mesh(
    slab(0.98, 0.98, 0.07, 0.28, 0.02),
    new THREE.MeshPhysicalMaterial({ color: 0x4a4e59, roughness: 0.35, metalness: 0.5, clearcoat: 0.8 }),
  );
  cam.add(island);
  const lensGlass = new THREE.MeshPhysicalMaterial({
    color: 0x05070d,
    roughness: 0.04,
    metalness: 0.6,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
  });
  for (const [lx, ly] of [
    [0.21, 0.21],
    [0.21, -0.21],
    [-0.21, 0],
  ]) {
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.07, 40), titanium);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(lx, ly, -0.05);
    cam.add(rim);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.15, 40), lensGlass);
    glass.rotation.y = Math.PI;
    glass.position.set(lx, ly, -0.087);
    cam.add(glass);
    const iris = new THREE.Mesh(
      new THREE.CircleGeometry(0.06, 24),
      new THREE.MeshBasicMaterial({ color: 0x1b2a55 }),
    );
    iris.rotation.y = Math.PI;
    iris.position.set(lx, ly, -0.088);
    cam.add(iris);
  }
  const flash = new THREE.Mesh(
    new THREE.CircleGeometry(0.06, 24),
    new THREE.MeshBasicMaterial({ color: 0xfff1cc, toneMapped: false }),
  );
  flash.rotation.y = Math.PI;
  flash.position.set(-0.26, 0.3, -0.037);
  cam.add(flash);
  group.add(cam);

  // botões laterais
  for (const [x, y, len] of [
    [W / 2, 0.55, 0.6],
    [-W / 2, 0.95, 0.34],
    [-W / 2, 0.5, 0.34],
  ]) {
    const b = new THREE.Mesh(new RoundedBoxGeometry(0.035, len, 0.085, 3, 0.015), titanium);
    b.position.set(x, y, 0);
    group.add(b);
  }

  // porta de carga e saídas de som
  const port = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.03, 0.09, 3, 0.012), hole);
  port.position.set(0, -H / 2, 0);
  group.add(port);
  for (const sx of [-0.62, -0.5, -0.38, 0.38, 0.5, 0.62]) {
    const dot = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.03, 12), hole);
    dot.position.set(sx, -H / 2, 0);
    group.add(dot);
  }

  // realces
  const tela = glowDecal(W - 0.06, H - 0.06, frameDraw(BLUE, 0.2));
  tela.position.z = D / 2 + 0.012;
  group.add(tela);
  highlights.tela = tela;

  const battery = glowDecal(1.45, 2.0, (ctx, w, h) => {
    frameDraw(GREEN, 0.1)(ctx, w, h);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(74, 222, 128, 0.85)";
    ctx.beginPath();
    ctx.roundRect(w * 0.18, h * 0.8, w * 0.52, h * 0.05, 8);
    ctx.fill();
    ctx.fillStyle = "rgba(74, 222, 128, 0.25)";
    ctx.beginPath();
    ctx.roundRect(w * 0.18, h * 0.8, w * 0.64, h * 0.05, 8);
    ctx.fill();
  });
  battery.rotation.y = Math.PI;
  battery.position.set(0, -0.62, -D / 2 - 0.014);
  group.add(battery);
  highlights.bateria = battery;

  const board = glowDecal(0.72, 1.35, (ctx, w, h) => {
    frameDraw(VIOLET, 0.12)(ctx, w, h);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(170, 130, 255, 0.7)";
    for (let y = h * 0.16; y < h * 0.86; y += h * 0.09)
      ctx.fillRect(w * 0.22, y, w * 0.56, 4);
  });
  board.rotation.y = Math.PI;
  board.position.set(-0.5, 1.2, -D / 2 - 0.014);
  group.add(board);
  highlights.placa = board;

  const camGlow = glowDecal(1.2, 1.2, frameDraw(BLUE, 0.3));
  camGlow.rotation.y = Math.PI;
  camGlow.position.set(0.42, 1.42, -D / 2 - 0.13);
  group.add(camGlow);
  highlights.camera = camGlow;

  const portGlow = glowDecal(0.8, 0.34, frameDraw(BLUE, 0.4));
  portGlow.rotation.x = Math.PI / 2;
  portGlow.position.set(0, -H / 2 - 0.03, 0);
  group.add(portGlow);
  highlights.conector = portGlow;

  finish(group);
  return {
    group,
    highlights,
    screenMaterial: screen.material,
    floorY: -2.25,
    glow: 0x7957ff,
    anchors: {
      tela: { pos: v(0, 0.1, D / 2 + 0.05), normal: v(0, 0, 1) },
      bateria: { pos: v(0, -0.62, -D / 2 - 0.05), normal: v(0, 0, -1) },
      conector: { pos: v(0, -H / 2 - 0.06, 0), normal: v(0, -1, 0) },
      camera: { pos: v(0.42, 1.42, -D / 2 - 0.16), normal: v(0, 0, -1) },
      placa: { pos: v(-0.5, 1.2, -D / 2 - 0.05), normal: v(0, 0, -1) },
    },
  };
}

/* ------------------------------------------------------------------ */
/* Notebook gamer                                                      */
/* ------------------------------------------------------------------ */

function createNotebook(): DeviceModel {
  const root = new THREE.Group();
  const group = new THREE.Group();
  group.scale.setScalar(0.86);
  root.add(group);
  const highlights: Record<string, THREE.Object3D> = {};

  const W = 4.6;
  const DEPTH = 3.1;
  const BASE_Y = -0.95;
  const DECK = BASE_Y + 0.085;

  const shell = new THREE.MeshPhysicalMaterial({
    color: 0x1a1d25,
    metalness: 0.85,
    roughness: 0.42,
    clearcoat: 0.25,
  });
  const keyMat = new THREE.MeshStandardMaterial({ color: 0x0d0e12, roughness: 0.55 });

  // base
  // carcaça, teclado e tampa vêm do kit modelado (nb_*); o que é desenhado aqui
  // aparece só enquanto o arquivo carrega, ou se ele falhar
  // as medidas abaixo (tela, teclado, dobradiça) seguem esse modelo: ver tools/blender/kit.py
  const detailed = (name: string) => (kit: Kit) => {
    const part = kit.part(name);
    part.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!mat) return;
      // plástico fosco do Nitro: sem isso a carcaça espelha as caixas de luz
      if (mat.name === "Base") mat.roughness = 0.64;
      // letras e contornos das teclas acesos em vermelho
      if (mat.name === "Keyboard side") (o as THREE.Mesh).material = keyLight;
    });
    return part;
  };
  // o Nitro 5 tem teclado com luz vermelha de uma cor só: letras acesas em
  // vermelho e contorno vermelho nas teclas WASD e nas setas
  const keyLight = new THREE.MeshBasicMaterial({ toneMapped: false });
  keyLight.color.setRGB(1, 0.13, 0.11).multiplyScalar(1.5);

  const base = new THREE.Mesh(slab(W, DEPTH, 0.17, 0.16, 0.03), shell);
  base.rotation.x = -Math.PI / 2;
  base.position.y = BASE_Y;
  group.add(fromKit(base, detailed("nb_base")));

  // camada de cima (teclado, touchpad, saída de ar): sobe na vista explodida
  // a origem fica na dobradiça, para a camada poder girar como um capô
  const deckPivot = new THREE.Group();
  deckPivot.position.set(0, DECK, -DEPTH / 2);
  group.add(deckPivot);
  const deck = new THREE.Group();
  deck.position.set(0, -DECK, DEPTH / 2);
  deckPivot.add(deck);
  const deckPlate = new THREE.Mesh(slab(W, DEPTH, 0.03, 0.16, 0.012), shell);
  deckPlate.rotation.x = -Math.PI / 2;
  deckPlate.position.y = DECK - 0.014;
  const deckSimple = new THREE.Group();
  deckSimple.add(deckPlate);
  deck.add(fromKit(deckSimple, detailed("nb_deck")));

  // retroiluminação vermelha sob as teclas
  const KB_W = 4.316;
  const KB_D = 1.349;
  const KB_Z = -0.408;
  const rgbTex = canvasTexture(512, 160, (ctx, w, h) => {
    ctx.fillStyle = "#7a0a0c";
    ctx.fillRect(0, 0, w, h);
    // os LEDs ficam sob o meio do teclado: a luz cai um pouco para as bordas
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.6);
    g.addColorStop(0, "rgba(255, 38, 32, 1)");
    g.addColorStop(0.7, "rgba(226, 22, 22, 0.85)");
    g.addColorStop(1, "rgba(150, 12, 14, 0.5)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  const rgb = new THREE.Mesh(
    new THREE.PlaneGeometry(KB_W, KB_D),
    // entre as teclas vaza pouca luz: o brilho forte fica nas letras
    new THREE.MeshBasicMaterial({ map: rgbTex, color: 0x8c8c8c, toneMapped: false }),
  );
  rgb.rotation.x = -Math.PI / 2;
  rgb.position.set(0, DECK - 0.011, KB_Z); // rente ao fundo do rebaixo, sob as teclas
  deck.add(rgb);
  // clarão vermelho que sobe do teclado
  const keyGlow = halo(0xff1e1e, 0.16);
  keyGlow.scale.set(KB_W * 1.25, KB_D * 1.5, 1);
  keyGlow.position.set(0, DECK + 0.06, KB_Z);
  deck.add(keyGlow);

  const COLS = 15;
  const ROWS = 5;
  const pitchX = KB_W / COLS;
  const pitchZ = KB_D / ROWS;
  const keys = new THREE.InstancedMesh(
    new RoundedBoxGeometry(pitchX - 0.045, 0.05, pitchZ - 0.045, 2, 0.012),
    keyMat,
    COLS * ROWS,
  );
  const m4 = new THREE.Matrix4();
  let k = 0;
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      m4.setPosition(
        -KB_W / 2 + pitchX * (c + 0.5),
        DECK + 0.028,
        KB_Z - KB_D / 2 + pitchZ * (r + 0.5),
      );
      keys.setMatrixAt(k++, m4);
    }
  deckSimple.add(keys);

  // touchpad
  const pad = new THREE.Mesh(
    roundedFace(1.5, 0.9, 0.06),
    new THREE.MeshPhysicalMaterial({ color: 0x23262f, roughness: 0.25, metalness: 0.6, clearcoat: 0.6 }),
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(0, DECK + 0.003, 0.98);
  deckSimple.add(pad);

  // saída de ar junto à dobradiça
  const ventTex = canvasTexture(512, 32, (ctx, w, h) => {
    ctx.fillStyle = "#050608";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#2b2f3a";
    for (let x = 4; x < w; x += 10) ctx.fillRect(x, 5, 4, h - 10);
  });
  const vent = new THREE.Mesh(
    new THREE.PlaneGeometry(4.0, 0.16),
    new THREE.MeshStandardMaterial({ map: ventTex, roughness: 0.8 }),
  );
  vent.rotation.x = -Math.PI / 2;
  vent.position.set(0, DECK + 0.003, -1.36);
  deckSimple.add(vent);

  // tampa (dobradiça na borda de trás, inclinada para trás)
  const hinge = new THREE.Group();
  hinge.position.set(0, DECK - 0.032, -DEPTH / 2 + 0.02);
  hinge.rotation.x = -Math.PI / 6;
  group.add(hinge);

  const LID_H = 3.2;
  const SCREEN_W = 4.407;
  const SCREEN_H = 2.461;
  const SCREEN_Y = 1.745;
  const SCREEN_Z = -0.025; // a tela fica rebaixada na moldura
  const lid = new THREE.Mesh(slab(W, LID_H, 0.09, 0.16, 0.02), shell);
  lid.position.set(0, LID_H / 2, SCREEN_Z - 0.047);
  const lidSimple = new THREE.Group();
  lidSimple.add(lid);
  hinge.add(fromKit(lidSimple, detailed("nb_lid")));

  const screenTex = canvasTexture(1024, 640, (ctx, w, h) => {
    ctx.fillStyle = "#0b0320";
    ctx.fillRect(0, 0, w, h);
    const blob = (x: number, y: number, r: number, c: string) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, c);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    };
    blob(w * 0.2, h * 0.8, w * 0.5, "#e040fb");
    blob(w * 0.8, h * 0.22, w * 0.5, "#22d3ee");
    blob(w * 0.6, h * 0.95, w * 0.45, "#6366f1");
    // horizonte em grade, estilo jogo
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 2;
    for (let i = -12; i <= 12; i++) {
      ctx.beginPath();
      ctx.moveTo(w / 2 + i * 26, h * 0.62);
      ctx.lineTo(w / 2 + i * 150, h);
      ctx.stroke();
    }
    for (let j = 0; j < 7; j++) {
      const y = h * 0.62 + Math.pow(j / 6, 2) * h * 0.38;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.font = "700 92px system-ui, sans-serif";
    ctx.shadowColor = "rgba(255,255,255,0.7)";
    ctx.shadowBlur = 30;
    ctx.fillText("NONITRO LAB", w / 2, h * 0.42);
    ctx.shadowBlur = 0;
    ctx.font = "600 26px system-ui, sans-serif";
    ctx.fillStyle = "#bef264";
    ctx.textAlign = "right";
    ctx.fillText("144 FPS", w - 30, 46);
  });
  const screen = new THREE.Mesh(
    roundedFace(SCREEN_W, SCREEN_H, 0.02),
    new THREE.MeshPhysicalMaterial({
      color: 0x000000,
      emissive: 0xffffff,
      emissiveMap: screenTex,
      emissiveIntensity: 1,
      roughness: 0.12,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    }),
  );
  screen.position.set(0, SCREEN_Y, SCREEN_Z + 0.002);
  hinge.add(screen);
  const bezel = new THREE.Mesh(
    roundedFace(W - 0.06, LID_H - 0.06, 0.13),
    new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 0.4 }),
  );
  bezel.position.set(0, LID_H / 2, SCREEN_Z);
  lidSimple.add(bezel);

  // costas da tampa com filete luminoso
  const lidBackTex = canvasTexture(1024, 640, (ctx, w, h) => {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#e040fb";
    ctx.shadowColor = "#e040fb";
    ctx.shadowBlur = 24;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.78);
    ctx.lineTo(w * 0.42, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.stroke();
  });
  const lidBack = new THREE.Mesh(
    new THREE.PlaneGeometry(W - 0.4, LID_H - 0.4),
    new THREE.MeshBasicMaterial({
      map: lidBackTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  lidBack.userData.noPick = true;
  lidBack.rotation.y = Math.PI;
  lidBack.position.set(0, LID_H / 2, SCREEN_Z - 0.095);
  lidSimple.add(lidBack);

  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.7, 20), shell);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, DECK - 0.01, -DEPTH / 2 + 0.03);
  group.add(fromKit(bar, () => new THREE.Group())); // o kit traz as dobradiças na tampa

  // realces
  const tela = glowDecal(SCREEN_W + 0.04, SCREEN_H + 0.04, frameDraw(BLUE, 0.05));
  tela.position.set(0, SCREEN_Y, SCREEN_Z + 0.014);
  hinge.add(tela);
  highlights.tela = tela;

  const sys = glowDecal(1.7, 0.4, (ctx, w, h) => {
    frameDraw(BLUE, 0.3)(ctx, w, h);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#fff";
    ctx.font = `600 ${h * 0.3}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("INSTALANDO SISTEMA…", w / 2, h / 2);
  });
  sys.position.set(-1.2, 0.9, SCREEN_Z + 0.018);
  hinge.add(sys);
  highlights.sistema = sys;

  const kb = glowDecal(KB_W + 0.16, KB_D + 0.16, frameDraw(BLUE, 0.06));
  kb.rotation.x = -Math.PI / 2;
  kb.position.set(0, DECK + 0.07, KB_Z);
  group.add(kb);
  highlights.teclado = kb;

  const heat = glowDecal(4.2, 0.42, frameDraw(AMBER, 0.4));
  heat.rotation.x = -Math.PI / 2;
  heat.position.set(0, DECK + 0.1, -1.55);
  group.add(heat);
  highlights.termica = heat;

  const up = glowDecal(1.25, 0.7, (ctx, w, h) => {
    frameDraw(GREEN, 0.12)(ctx, w, h);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(74, 222, 128, 0.8)";
    for (let x = w * 0.18; x < w * 0.84; x += w * 0.07)
      ctx.fillRect(x, h * 0.3, w * 0.03, h * 0.4);
  });
  up.rotation.x = -Math.PI / 2;
  up.position.set(1.6, DECK + 0.03, 0.98);
  group.add(up);
  highlights.upgrade = up;

  finish(root);

  // âncoras no espaço do `root` (o group interno tem escala 0.86)
  const s = 0.86;
  const lidPoint = (x: number, y: number, z: number) => {
    const p = v(x, y, z).applyEuler(hinge.rotation).add(hinge.position);
    return p.multiplyScalar(s);
  };
  const lidNormal = v(0, 0, 1).applyEuler(hinge.rotation);
  const up3 = v(0, 1, 0);
  const model: DeviceModel = {
    group: root,
    highlights,
    floorY: (DECK - 0.27) * s,
    glow: 0xc04bf7,
    anchors: {
      tela: { pos: lidPoint(0, SCREEN_Y + 0.2, 0.05), normal: lidNormal },
      sistema: { pos: lidPoint(-1.2, 0.9, 0.05), normal: lidNormal },
      teclado: { pos: v(0, DECK + 0.14, KB_Z).multiplyScalar(s), normal: up3 },
      termica: { pos: v(-1.4, DECK + 0.14, -1.55).multiplyScalar(s), normal: up3 },
      upgrade: { pos: v(1.6, DECK + 0.1, 0.98).multiplyScalar(s), normal: up3 },
    },
  };
  rigNotebook(model, group, deckPivot, DECK, s, KB_Z + DEPTH / 2);
  finish(root);
  return model;
}

/* ------------------------------------------------------------------ */
/* Controle                                                            */
/* ------------------------------------------------------------------ */

/** Versão simples, mostrada só enquanto o modelo detalhado carrega. */
function createController(): DeviceModel {
  const group = new THREE.Group();
  const highlights: Record<string, THREE.Object3D> = {};
  const white = new THREE.MeshPhysicalMaterial({ color: 0xe6e8ec, roughness: 0.5, clearcoat: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x0c0d11, roughness: 0.6 });

  const body = new THREE.Mesh(new RoundedBoxGeometry(3.4, 1.5, 0.7, 6, 0.3), white);
  body.position.y = 0.3;
  group.add(body);
  for (const side of [1, -1]) {
    const grip = new THREE.Mesh(new RoundedBoxGeometry(0.95, 1.9, 0.75, 6, 0.36), white);
    grip.position.set(side * 1.55, -0.45, -0.05);
    grip.rotation.z = side * 0.22;
    group.add(grip);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.25, 32), dark);
    stick.rotation.x = Math.PI / 2;
    stick.position.set(side * 0.82, 0, 0.42);
    group.add(stick);
  }

  const ring = glowDecal(0.95, 0.95, frameDraw(BLUE, 0.5));
  group.add(ring);
  highlights.analogico = ring;
  const buttons = glowDecal(1.15, 1.15, frameDraw(VIOLET, 0.5));
  group.add(buttons);
  highlights.botoes = buttons;
  const board = glowDecal(1.6, 0.9, frameDraw(GREEN, 0.2));
  group.add(board);
  highlights.placa = board;
  const port = glowDecal(0.8, 0.4, frameDraw(AMBER, 0.4));
  port.rotation.x = -Math.PI / 2;
  group.add(port);
  highlights.conector = port;
  const battery = glowDecal(1.7, 1.0, frameDraw(GREEN, 0.15));
  battery.rotation.y = Math.PI;
  group.add(battery);
  highlights.bateria = battery;

  const model: DeviceModel = {
    group,
    highlights,
    floorY: -1.7,
    glow: 0x168bff,
    anchors: controllerAnchors(),
  };
  for (const [id, a] of Object.entries(model.anchors)) {
    const off = id === "conector" ? 1.1 : 0.45;
    a.pos.addScaledVector(a.normal, off);
    highlights[id].position.copy(a.pos);
  }
  finish(group);
  return model;
}

/** Posições aproximadas; o encaixe fino é feito por raio no modelo real. */
function controllerAnchors(): Record<string, Anchor> {
  return {
    analogico: { pos: v(-0.82, -0.03, 0), normal: v(0, 0, 1) },
    botoes: { pos: v(1.32, 0.7, 0), normal: v(0, 0, 1) },
    placa: { pos: v(0, 0.95, 0), normal: v(0, 0, 1) },
    conector: { pos: v(0, 0, -0.2), normal: v(0, 1, 0) },
    bateria: { pos: v(0, 0.15, 0), normal: v(0, 0, -1) },
  };
}

type PadGlyph = "triangle" | "circle" | "cross" | "square" | "up" | "down" | "left" | "right";

/**
 * Topo de cada botão do controle, nas coordenadas da malha: posição, normal
 * e símbolo. O modelo não traz os símbolos, então eles são desenhados aqui.
 */
const PAD_BUTTONS: [pos: number[], normal: number[], glyph: PadGlyph][] = [
  [[-2.9349, 0.519, 0.4667], [-0.14, 0.975, 0.173], "triangle"],
  [[-3.074, 0.5129, 0.3153], [-0.246, 0.96, 0.131], "circle"],
  [[-2.9384, 0.5646, 0.1782], [-0.167, 0.983, 0.08], "cross"],
  [[-2.8211, 0.5589, 0.3201], [-0.108, 0.98, 0.169], "square"],
  [[-1.7281, 0.5364, 0.4147], [0.154, 0.974, 0.166], "up"],
  [[-1.7321, 0.5667, 0.209], [0.191, 0.976, 0.108], "down"],
  [[-1.6252, 0.5298, 0.3161], [0.224, 0.967, 0.121], "left"],
  [[-1.8297, 0.5682, 0.3147], [0.13, 0.977, 0.169], "right"],
];

function padGlyphTexture(glyph: PadGlyph) {
  return canvasTexture(128, 128, (ctx, w) => {
    const c = w / 2;
    // no controle de verdade os símbolos são cinza, impressos por baixo da tampa transparente
    ctx.strokeStyle = ctx.fillStyle = "#636975";
    ctx.lineWidth = 9;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    if (glyph === "circle") {
      ctx.arc(c, c, 31, 0, Math.PI * 2);
    } else if (glyph === "square") {
      ctx.rect(c - 28, c - 28, 56, 56);
    } else if (glyph === "cross") {
      ctx.moveTo(c - 28, c - 28);
      ctx.lineTo(c + 28, c + 28);
      ctx.moveTo(c + 28, c - 28);
      ctx.lineTo(c - 28, c + 28);
    } else if (glyph === "triangle") {
      ctx.moveTo(c, c - 34);
      ctx.lineTo(c + 35, c + 26);
      ctx.lineTo(c - 35, c + 26);
      ctx.closePath();
    } else {
      // seta do direcional: triângulo cheio apontando para fora
      const turn = { up: 0, right: 1, down: 2, left: 3 }[glyph];
      ctx.translate(c, c);
      ctx.rotate((turn * Math.PI) / 2);
      ctx.moveTo(0, -30);
      ctx.lineTo(20, -4);
      ctx.lineTo(-20, -4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.stroke();
  });
}

/** Quanto o símbolo fica abaixo do topo da tampa transparente, nas unidades da malha. */
const GLYPH_DEPTH = 0.006;

/** Põe os símbolos (△ ○ × □ e setas) dentro dos botões do controle, sob a tampa. */
function addPadGlyphs(scene: THREE.Object3D) {
  const caps = scene.getObjectByName("polySurface115_Transparent_0");
  if (!caps) return;
  caps.renderOrder = 2;
  const geo = new THREE.PlaneGeometry(0.112, 0.112);
  const top = v(0, 0, 1);
  for (const [p, n, glyph] of PAD_BUTTONS) {
    const normal = v(n[0], n[1], n[2]).normalize();
    // "para cima" do símbolo aponta para os gatilhos
    const up = top.clone().addScaledVector(normal, -top.dot(normal)).normalize();
    const right = new THREE.Vector3().crossVectors(up, normal);
    const decal = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        map: padGlyphTexture(glyph),
        transparent: true,
        depthWrite: false,
      }),
    );
    decal.matrixAutoUpdate = false;
    decal.matrix
      .makeBasis(right, up, normal)
      .setPosition(v(p[0], p[1], p[2]).addScaledVector(normal, -GLYPH_DEPTH));
    decal.renderOrder = 1; // antes da tampa transparente, que passa por cima com o brilho
    decal.userData.noPick = true;
    caps.add(decal);
  }
}

/**
 * Troca o controle simples pelo modelo em /models/controller.glb:
 * "Sony PS5 DualSense Controller", de Jayakrishnan Marath
 * (sketchfab.com/jayhystic22), licença CC BY 4.0. Crédito em public/models/CREDITS.txt.
 * O arquivo publicado traz só a malha, a sombra de contato e o relevo dos
 * gatilhos; a aparência de cada peça é definida em controllerMaterials().
 */
export async function upgradeController(model: DeviceModel) {
  const gltf = await gltfLoader().loadAsync(modelUrl("controller"));
  const scene = gltf.scene;
  const materials = controllerMaterials();
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const old = mesh.material as THREE.MeshStandardMaterial;
    const next = materials[old.name];
    if (!next) return;
    if ("aoMap" in next) {
      const std = next as THREE.MeshStandardMaterial;
      std.aoMap = old.aoMap;
      if (old.normalMap) {
        std.normalMap = old.normalMap;
        std.normalScale.copy(old.normalScale);
      }
    }
    mesh.material = next;
  });
  scene.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  scene.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-1);
  const holder = new THREE.Group();
  holder.add(scene);
  holder.scale.setScalar(4.3 / size.x);
  // o arquivo vem deitado, com a frente para cima e os gatilhos para a câmera:
  // levanta (frente para a câmera) e gira para os gatilhos ficarem em cima
  holder.quaternion
    .setFromAxisAngle(v(0, 0, 1), Math.PI)
    .multiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), Math.PI / 2));

  swapIn(model, holder, controllerAnchors());
  model.floorY = -1.75;
  addPadGlyphs(scene);
  addLightBar(model, scene);
  rigController(model, holder);
}

/** Granulado fino do plástico fosco, como mapa de relevo que se repete. */
function grainNormal(repeat: number) {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const h = new Float32Array(size * size);
  let seed = 7;
  for (let i = 0; i < h.length; i++) {
    seed = (seed * 16807) % 2147483647;
    h[i] = seed / 2147483647;
  }
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = at(x + 1, y) - at(x - 1, y);
      const dy = at(x, y + 1) - at(x, y - 1);
      const i = (y * size + x) * 4;
      img.data[i] = 128 + dx * 90;
      img.data[i + 1] = 128 + dy * 90;
      img.data[i + 2] = 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}

/** Aparência de cada peça do controle, pelo nome do material no arquivo. */
function controllerMaterials(): Record<string, THREE.Material> {
  const grain = grainNormal(28);
  const shell = () =>
    new THREE.MeshPhysicalMaterial({
      color: 0xd9dbe0,
      roughness: 0.62,
      normalMap: grain,
      normalScale: new THREE.Vector2(0.22, 0.22),
      sheen: 0.25,
      sheenRoughness: 0.6,
      sheenColor: new THREE.Color(0xffffff),
      envMapIntensity: 0.8,
    });
  const piano = () =>
    new THREE.MeshPhysicalMaterial({
      color: 0x08090c,
      roughness: 0.2,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    });
  // as carcaças são vistas por dentro quando o controle abre
  const inside = <T extends THREE.Material>(m: T) => {
    m.side = THREE.DoubleSide;
    return m;
  };
  return {
    Side_Panels: inside(shell()),
    Back_Baseq: inside(shell()),
    Front_Panel: new THREE.MeshPhysicalMaterial({ color: 0xdfe1e5, roughness: 0.5, envMapIntensity: 0.8 }),
    SPCB: new THREE.MeshPhysicalMaterial({ color: 0xe2e4e8, roughness: 0.4, clearcoat: 0.3 }),
    Buttons: new THREE.MeshStandardMaterial({ color: 0xeceef2, roughness: 0.42 }),
    Front_Base: inside(piano()),
    FBCB: piano(),
    Logo: piano(),
    Default_Material: inside(new THREE.MeshStandardMaterial({ color: 0x16181d, roughness: 0.45, metalness: 0.3 })),
    Thumb_Top: new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.82 }),
    Trigger_Buttons: new THREE.MeshPhysicalMaterial({ color: 0x0e0f13, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.5 }),
    // tampas de acrílico cristal: quase invisíveis, o que aparece é o reflexo
    // por cima do branco e do símbolo que ficam embaixo
    Transparent: new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.04,
      transparent: true,
      opacity: 0.2,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      specularIntensity: 1,
      envMapIntensity: 1.5,
      depthWrite: false,
    }),
    Emmissive: new THREE.MeshBasicMaterial({ color: LIGHT_BAR, toneMapped: false }),
    Gold_Plates_Below: new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 1, roughness: 0.3 }),
    Port: new THREE.MeshStandardMaterial({ color: 0xaab0ba, metalness: 1, roughness: 0.35 }),
  };
}

const LIGHT_BAR = 0x2f8dff;
/** Opacidade do clarão azul em volta da barra de luz. */
const GLOW = 0.5;

/**
 * Barra de luz do controle acesa: a peça luminosa já vem no modelo, aqui
 * entram o clarão que ela joga na carcaça e uma respiração lenta no brilho.
 */
function addLightBar(model: DeviceModel, scene: THREE.Object3D) {
  const bar = scene.getObjectByName("Joystick2Front_Panel_Box1_Emmissive_0") as THREE.Mesh | undefined;
  if (!bar?.isMesh) return;
  // no arquivo a peça luminosa fica escondida sob o touchpad: alarga para as
  // bordas aparecerem nas duas frestas laterais, como no controle de verdade
  widen(model.group, bar, 1.075);
  const strips: THREE.MeshBasicMaterial[] = [];
  const material = bar.material as THREE.MeshBasicMaterial;
  const glows: THREE.Sprite[] = [];
  const pad = scene.getObjectByName("Joystick2Front_Panel1_Front_Panel_0") as THREE.Mesh | undefined;
  if (pad?.isMesh) {
    // faixas de luz nas duas laterais do touchpad, acompanhando a borda dele
    for (const side of [-1, 1]) {
      const edge = padEdge(model.group, pad, side);
      const points: number[] = [];
      const index: number[] = [];
      edge.forEach((e, i) => {
        // borda de dentro um pouco sob o touchpad, a de fora descendo para a fresta
        points.push(e.x - side * 0.008, e.y, e.z - 0.01, e.x + side * 0.075, e.y, e.z - 0.04);
        if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
      geo.setIndex(index);
      const lit = material.clone();
      lit.side = THREE.DoubleSide;
      const strip = new THREE.Mesh(geo, lit);
      strip.userData.noPick = true;
      strip.raycast = () => {};
      adoptIn(model.group, bar.parent!, strip);
      strips.push(lit);
      // clarão azul que a faixa joga no touchpad e na carcaça
      for (let i = 1; i < edge.length; i += 2) {
        const glow = halo(LIGHT_BAR, GLOW, false);
        glow.scale.set(0.46, 0.46, 1);
        attachIn(model.group, bar.parent!, glow, v(edge[i].x + side * 0.03, edge[i].y, edge[i].z + 0.03));
        glows.push(glow);
      }
    }
    addPlayerLeds(model, scene, pad);
  }
  const base = new THREE.Color(LIGHT_BAR);
  const core = new THREE.Color(0x8cc8ff);
  let t = 0;
  const prev = model.tick;
  model.tick = (dt) => {
    prev?.(dt);
    t += dt;
    const k = 0.82 + 0.18 * Math.sin(t * 1.6);
    material.color.copy(base).multiplyScalar(1.6 * k);
    // as faixas são o miolo da luz: mais claras que o azul do clarão
    for (const lit of strips) lit.color.copy(core).multiplyScalar(1.25 * k);
    for (const glow of glows) glow.material.opacity = GLOW * k;
  };
}

/** Borda lateral do touchpad (side: -1 esquerda, 1 direita), de baixo para cima, no espaço de `root`. */
function padEdge(root: THREE.Object3D, pad: THREE.Mesh, side: number) {
  const ROWS = 9;
  root.updateMatrixWorld(true);
  const rel = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(pad.matrixWorld);
  const box = boxIn(root, pad);
  const pos = pad.geometry.attributes.position;
  const p = new THREE.Vector3();
  const rows: (THREE.Vector3 | undefined)[] = new Array(ROWS).fill(undefined);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(rel);
    const row = Math.max(0, Math.min(ROWS - 1, Math.floor(((p.y - box.min.y) / (box.max.y - box.min.y)) * ROWS)));
    const far = rows[row];
    if (!far || p.x * side > far.x * side) rows[row] = p.clone();
  }
  // a última fileira é a dobra de cima do touchpad, onde a faixa já acabou
  return rows.slice(0, ROWS - 1).filter((r): r is THREE.Vector3 => !!r);
}

/**
 * Indicador de jogador: cinco pontos de luz sob o touchpad. Com um controle
 * ligado (jogador 1) só o do meio acende.
 */
function addPlayerLeds(model: DeviceModel, scene: THREE.Object3D, pad: THREE.Mesh) {
  const root = model.group;
  const box = boxIn(root, pad);
  const cx = (box.min.x + box.max.x) / 2;
  const ray = new THREE.Raycaster();
  const dir = v(0, 0, -1).transformDirection(root.matrixWorld);
  const dot = new THREE.CircleGeometry(0.015, 16);
  const off = new THREE.MeshBasicMaterial({ color: 0x262a33 });
  const on = new THREE.MeshBasicMaterial({ toneMapped: false });
  on.color.setScalar(1.5);
  for (let i = -2; i <= 2; i++) {
    const at = v(cx + i * 0.062, box.min.y - 0.1, 2); // abaixo da aba do touchpad, que cobre o que fica rente
    ray.set(at.clone().applyMatrix4(root.matrixWorld), dir);
    const hit = ray.intersectObject(scene, true)[0];
    if (!hit) continue;
    const led = new THREE.Mesh(dot, i === 0 ? on : off);
    led.position.copy(root.worldToLocal(hit.point.clone())).add(v(0, 0, 0.004));
    led.userData.noPick = true;
    led.raycast = () => {};
    adoptIn(root, hit.object, led);
    if (i !== 0) continue;
    const glow = halo(0xdfe8ff, 0.55);
    glow.scale.set(0.16, 0.16, 1);
    attachIn(root, hit.object, glow, root.worldToLocal(hit.point.clone()).add(v(0, 0, 0.02)));
  }
}

/* ------------------------------------------------------------------ */
/* PC gamer                                                            */
/* ------------------------------------------------------------------ */

/** Posições aproximadas; o encaixe fino é feito por raio no modelo real. */
function pcAnchors(): Record<string, Anchor> {
  return {
    montagem: { pos: v(0, 0.1, 0.2), normal: v(1, 0, 0) },
    limpeza: { pos: v(0, 1.05, -0.9), normal: v(1, 0, 0) },
    upgrade: { pos: v(0, -0.75, 0.1), normal: v(1, 0, 0) },
    // neste modelo a frente (três ventoinhas) aponta para -Z
    formatacao: { pos: v(0, 0.9, 0), normal: v(0, 0, -1) },
    diagnostico: { pos: v(0, -1.2, 0), normal: v(0, 0, 1) },
  };
}

/** Gabinete simples, mostrado só enquanto o modelo detalhado carrega. */
function createPC(): DeviceModel {
  const group = new THREE.Group();
  const highlights: Record<string, THREE.Object3D> = {};
  const tower = new THREE.Mesh(
    new RoundedBoxGeometry(1.7, 3.8, 3.6, 4, 0.08),
    new THREE.MeshPhysicalMaterial({ color: 0x0c0d12, roughness: 0.3, metalness: 0.6, clearcoat: 0.6 }),
  );
  group.add(tower);

  const side = (w: number, h: number, color: string) => {
    const d = glowDecal(w, h, frameDraw(color, 0.12));
    d.rotation.y = Math.PI / 2;
    group.add(d);
    return d;
  };
  highlights.montagem = side(2.6, 2.6, BLUE);
  highlights.limpeza = side(1.1, 1.1, VIOLET);
  highlights.upgrade = side(2.2, 0.7, GREEN);
  const front = glowDecal(1.1, 1.1, frameDraw(BLUE, 0.3));
  group.add(front);
  highlights.formatacao = front;
  const back = glowDecal(1.2, 0.9, frameDraw(AMBER, 0.15));
  back.rotation.y = Math.PI;
  group.add(back);
  highlights.diagnostico = back;

  const model: DeviceModel = { group, highlights, floorY: -1.95, glow: 0xff3b3b, anchors: pcAnchors() };
  swapAnchorsOnly(model, tower);
  finish(group);
  return model;
}

/** Encaixa âncoras e realces na malha já presente (sem trocar nada). */
function swapAnchorsOnly(model: DeviceModel, obj: THREE.Object3D) {
  obj.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  for (const [id, a] of Object.entries(model.anchors)) {
    ray.set(a.pos.clone().addScaledVector(a.normal, 5), a.normal.clone().negate());
    const hit = ray.intersectObject(obj, true)[0];
    if (hit) a.pos.copy(hit.point);
    model.highlights[id]?.position.copy(a.pos).addScaledVector(a.normal, 0.035);
  }
}

/**
 * Troca o gabinete simples pelo modelo em /models/pc.glb:
 * "Custom Gaming PC", de Yolala3D | Y3D (Sketchfab), licença CC BY 4.0.
 * Crédito em public/models/CREDITS.txt. O arquivo publicado foi simplificado e
 * dividido em peças por tools/blender/pc_prepare.py: vidro em +X, frente em -Z.
 */
export async function upgradePC(model: DeviceModel) {
  const gltf = await gltfLoader().loadAsync(modelUrl("pc"));
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  scene.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-1);
  const holder = new THREE.Group();
  holder.add(scene);
  holder.scale.setScalar(3.9 / size.y);

  swapIn(model, holder, pcAnchors());
  model.floorY = -1.97;
  pcMaterials(scene);
  lightPC(model, scene);
  rigPC(model, holder);
}

/** Vidro fumê que deixa ver as peças e tela perfurada no topo; nenhum dos dois faz sombra. */
function pcMaterials(scene: THREE.Object3D) {
  const holes = canvasTexture(64, 64, (ctx, w) => {
    ctx.fillStyle = "#0b0c0f";
    ctx.fillRect(0, 0, w, w);
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(w / 2, w / 2, w * 0.3, 0, Math.PI * 2);
    ctx.fill();
  });
  holes.wrapS = holes.wrapT = THREE.RepeatWrapping;
  holes.repeat.set(48, 86);

  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (mat.name === "Glass") {
      mesh.material = new THREE.MeshPhysicalMaterial({
        name: "Glass",
        color: 0x0c1118,
        roughness: 0.04,
        metalness: 0,
        transparent: true,
        opacity: 0.2,
        envMapIntensity: 1.4,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      mesh.castShadow = mesh.receiveShadow = false;
      mesh.renderOrder = 2;
    } else if (mat.name === "TopMesh") {
      mat.map = holes;
      mat.transparent = true;
      mat.depthWrite = false;
      mat.side = THREE.DoubleSide;
      mesh.castShadow = false;
      mesh.renderOrder = 1;
    } else if (mat.transparent) {
      mesh.castShadow = false;
    }
  });
}

/** Luz RGB: as ventoinhas e as memórias já brilham; um clarão por ventoinha e uma lâmpada interna mudam de cor devagar. */
function lightPC(model: DeviceModel, scene: THREE.Object3D) {
  const glows: THREE.Sprite[] = [];
  scene.traverse((o) => {
    if (!/^Rotor_z_[123]$/.test(o.name)) return;
    const glow = halo(0xffffff, 0.2);
    glow.scale.setScalar(1.5);
    glow.position.copy(o.position);
    glow.position.z -= 0.25; // logo à frente da ventoinha
    o.parent!.add(glow);
    glows.push(glow);
  });
  const lamp = new THREE.PointLight(0xffffff, 1.1, 4.5, 1.6);
  lamp.position.set(0.35, 0.3, 0);
  scene.add(lamp);

  let t = 0;
  const prev = model.tick;
  model.tick = (dt) => {
    prev?.(dt);
    t += dt;
    lamp.color.setHSL((t * 0.06) % 1, 0.75, 0.62);
    glows.forEach((glow, i) => glow.material.color.setHSL((t * 0.06 + i * 0.12) % 1, 0.8, 0.6));
  };
}

const creators: Record<string, () => DeviceModel> = {
  ps5: createConsole,
  controller: createController,
  pc: createPC,
  iphone: createPhone,
  notebook: createNotebook,
};

/**
 * Monta um aparelho. Cada um só é construído quando vai aparecer: montar os
 * cinco de uma vez travava a página por segundos em celulares.
 */
export function createModel(id: string): DeviceModel {
  return creators[id]();
}
