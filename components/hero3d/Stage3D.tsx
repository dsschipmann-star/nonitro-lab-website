"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { createStudioEnvironment } from "./studio";
import {
  createModel,
  upgradeConsole,
  upgradeController,
  upgradePC,
  upgradePhone,
  type DeviceModel,
} from "./models";
import { applyExplode } from "./explode";

export type StageHotspot = {
  id: string;
  title: string;
  /** nome curto, mostrado ao lado do ponto durante a abertura da página */
  label?: string;
  /** ângulo (graus) que deixa a peça de frente: [inclinação, giro] */
  view: [number, number];
};

type Props = {
  deviceId: string;
  /** ângulo inicial do aparelho, em graus */
  view: [number, number];
  hotspots: StageHotspot[];
  activeId: string | null;
  /** muda sempre que o painel pede para girar até um ponto: "id:contador" */
  focusKey: string;
  /** +1 / -1: lado para onde o aparelho sai ao trocar */
  direction: number;
  onSelect: (id: string, rotate: boolean) => void;
  onInteract: () => void;
  onUnavailable: () => void;
  /** vista explodida: aparelho aberto mostrando as peças internas */
  open: boolean;
  /** ângulo (graus) que mostra melhor as camadas com o aparelho aberto */
  openView: [number, number];
  /** clique no aparelho: pede para abrir ou fechar */
  onToggleOpen: () => void;
  /** chamado quando a abertura termina (ou na hora, quando ela não roda) */
  onReady: () => void;
};

const rad = THREE.MathUtils.degToRad;
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = (x: number) => THREE.MathUtils.smoothstep(x, 0, 1);
/** distância da câmera que enquadra o aparelho numa área w × h */
const fitDist = (w: number, h: number) => 13.2 / Math.min(1, (w / h) * 0.92);
const smoother = (x: number) => THREE.MathUtils.smootherstep(x, 0, 1);
/** duração da abertura, em segundos */
const INTRO = 4.2;
/** quem já viu a abertura nesta visita só vê o trecho final dela */
const INTRO_SEEN_KEY = "nl-intro";
/** textura quadrada desenhada em canvas, para brilhos e marcas do piso */
function drawn(size: number, draw: (ctx: CanvasRenderingContext2D, size: number) => void) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  draw(c.getContext("2d")!, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Palco WebGL do hero. Cuida da cena, da abertura (o aparelho surge
 * desmontado no escuro, as peças se encaixam e a luz do estúdio acende),
 * da rotação por arraste, do realce ao passar o mouse e dos pontos
 * clicáveis (botões HTML reposicionados a cada quadro sobre o modelo).
 *
 * Depois da abertura a cena nunca fica parada: os reflexos deslizam, as
 * contraluzes orbitam, a base gira, partículas sobem e a câmera acompanha
 * o mouse.
 */
export default function Stage3D(props: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const waitRef = useRef<HTMLDivElement>(null);
  const dotRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const latest = useRef(props);
  latest.current = props;

  // Ponte entre o React e o laço de renderização.
  const api = useRef<{
    setDevice: (id: string, view: [number, number], dir: number) => void;
    focus: (view: [number, number]) => void;
  } | null>(null);

  useEffect(() => {
    const host = hostRef.current!;
    const canvas = canvasRef.current!;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      latest.current.onUnavailable();
      return;
    }
    // Celular e tablet: menos pixels e sombra menor. Telas de 3x custam caro
    // para a placa de vídeo e a diferença some com o antisserrilhamento.
    const touch = window.matchMedia("(pointer: coarse)").matches;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, touch ? 1.5 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const studio = createStudioEnvironment();
    const envRT = pmrem.fromScene(studio.scene, 0.02);
    studio.dispose();
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.85;

    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);

    // Luz principal + contraluzes nas cores da marca.
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(5, 7, 6);
    key.castShadow = true;
    key.shadow.mapSize.setScalar(touch ? 1024 : 2048);
    key.shadow.camera.left = -5;
    key.shadow.camera.right = 5;
    key.shadow.camera.top = 5;
    key.shadow.camera.bottom = -5;
    key.shadow.bias = -0.0006;
    key.shadow.radius = 6;
    scene.add(key);
    const rimBlue = new THREE.PointLight(0x168bff, 90, 30);
    rimBlue.position.set(-6, 2, -4);
    scene.add(rimBlue);
    const rimPurple = new THREE.PointLight(0xc04bf7, 90, 30);
    rimPurple.position.set(6, 3, -5);
    scene.add(rimPurple);
    const fill = new THREE.PointLight(0x9fd0ff, 14, 30);
    fill.position.set(-3, -1, 8);
    scene.add(fill);
    // feixe que varre o aparelho de tempos em tempos, como um scanner
    const scan = new THREE.PointLight(0xbfe0ff, 0, 30);
    scene.add(scan);

    // Tudo que gira junto fica no pivô.
    const pivot = new THREE.Group();
    scene.add(pivot);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(5, 48),
      new THREE.ShadowMaterial({ opacity: 0.45 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    pivot.add(floor);

    const glowCanvas = document.createElement("canvas");
    glowCanvas.width = glowCanvas.height = 256;
    const gctx = glowCanvas.getContext("2d")!;
    const grad = gctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, "rgba(255,255,255,0.55)");
    grad.addColorStop(0.5, "rgba(255,255,255,0.14)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, 256, 256);
    const glowMat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(glowCanvas),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 7.5), glowMat);
    glow.rotation.x = -Math.PI / 2;
    pivot.add(glow);

    // sombra de contato: escurece o chão logo abaixo do aparelho
    const contactCanvas = document.createElement("canvas");
    contactCanvas.width = contactCanvas.height = 256;
    const cctx = contactCanvas.getContext("2d")!;
    const cgrad = cctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    cgrad.addColorStop(0, "rgba(0,0,0,0.8)");
    cgrad.addColorStop(0.45, "rgba(0,0,0,0.38)");
    cgrad.addColorStop(1, "rgba(0,0,0,0)");
    cctx.fillStyle = cgrad;
    cctx.fillRect(0, 0, 256, 256);
    const contactMat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(contactCanvas),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const contact = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4), contactMat);
    contact.rotation.x = -Math.PI / 2;
    contact.renderOrder = 1;
    pivot.add(contact);

    // base de bancada: anéis e marcações finas, girando devagar
    const additive = (map: THREE.Texture) =>
      new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        opacity: 0,
      });
    const dialMat = additive(
      drawn(512, (ctx, size) => {
        const c = size / 2;
        ctx.translate(c, c);
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, 238, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, 168, 0, Math.PI * 2);
        ctx.stroke();
        for (let i = 0; i < 72; i++) {
          const long = i % 6 === 0;
          ctx.strokeStyle = `rgba(255,255,255,${long ? 0.6 : 0.3})`;
          ctx.beginPath();
          ctx.moveTo(226, 0);
          ctx.lineTo(long ? 204 : 215, 0);
          ctx.stroke();
          ctx.rotate(Math.PI / 36);
        }
        // três arcos mais fortes, para a rotação ser percebida
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.lineWidth = 3;
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.arc(0, 0, 238, 0, 0.5);
          ctx.stroke();
          ctx.rotate((Math.PI * 2) / 3);
        }
      }),
    );
    const dial = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 6.2), dialMat);
    dial.rotation.x = -Math.PI / 2;
    pivot.add(dial);

    // onda que se abre no piso quando a última peça encaixa
    const waveMat = additive(
      drawn(256, (ctx, size) => {
        const c = size / 2;
        const g = ctx.createRadialGradient(c, c, 0, c, c, c);
        g.addColorStop(0.7, "rgba(255,255,255,0)");
        g.addColorStop(0.86, "rgba(255,255,255,0.95)");
        g.addColorStop(0.94, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, size, size);
      }),
    );
    const wave = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), waveMat);
    wave.rotation.x = -Math.PI / 2;
    pivot.add(wave);

    // poeira iluminada flutuando no estúdio
    const MOTES = 70;
    const motePos = new Float32Array(MOTES * 3);
    const moteSeed = new Float32Array(MOTES);
    for (let i = 0; i < MOTES; i++) {
      motePos[i * 3] = (Math.random() - 0.5) * 10;
      motePos[i * 3 + 1] = (Math.random() - 0.5) * 7;
      motePos[i * 3 + 2] = (Math.random() - 0.5) * 6 - 0.5;
      moteSeed[i] = Math.random();
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({
      map: glowMat.map,
      color: 0xa9cdff,
      size: 0.1,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const motes = new THREE.Points(moteGeo, moteMat);
    motes.frustumCulled = false;
    scene.add(motes);

    const white = new THREE.Color(0xffffff);
    /** aparelhos já montados; cada um é construído na primeira vez que é pedido */
    const built: Record<string, DeviceModel> = {};
    const modelOf = (id: string) => (built[id] ??= createModel(id));
    // só em desenvolvimento: deixa inspecionar a cena pelo console do navegador
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __models: built, __THREE: THREE });
    let shown: DeviceModel | null = null;
    let shownId = "";

    const show = (id: string) => {
      if (shown) {
        applyExplode(shown, 0);
        pivot.remove(shown.group);
      }
      shown = modelOf(id);
      shownId = id;
      pivot.add(shown.group);
      floor.position.y = shown.floorY;
      glow.position.y = shown.floorY + 0.01;
      contact.position.y = shown.floorY + 0.02;
      dial.position.y = wave.position.y = shown.floorY + 0.015;
      glowMat.color.set(shown.glow);
      dialMat.color.set(shown.glow).lerp(white, 0.35);
      waveMat.color.copy(dialMat.color);
    };

    // Estado da animação.
    const first = latest.current;
    const s = {
      rx: rad(first.view[0]),
      ry: rad(first.view[1]),
      trx: rad(first.view[0]),
      try: rad(first.view[1]),
      t: 1,
      phase: "idle" as "idle" | "out" | "in",
      dir: 1,
      pending: null as null | { id: string; view: [number, number] },
      hoverId: null as string | null,
      /** abertura atual da vista explodida, de 0 a 1 */
      ex: 0,
    };
    const here = new THREE.Vector3();
    /** posição atual do ponto, entre a fechada e a aberta */
    const anchorPos = (a: DeviceModel["anchors"][string]) =>
      a.openPos ? here.copy(a.pos).lerp(a.openPos, s.ex) : here.copy(a.pos);
    show(first.deviceId);

    // modelo detalhado do console: entra assim que o arquivo carrega
    let disposed = false;
    const refit = (m: DeviceModel) => () => {
      if (disposed || shown !== m) return;
      floor.position.y = m.floorY;
      glow.position.y = m.floorY + 0.01;
      contact.position.y = m.floorY + 0.02;
      dial.position.y = wave.position.y = m.floorY + 0.015;
    };
    const loaders: Record<string, (m: DeviceModel) => Promise<void>> = {
      ps5: upgradeConsole,
      iphone: upgradePhone,
      pc: upgradePC,
      controller: upgradeController,
    };
    const started = new Set<string>();
    const ensure = (id: string): Promise<void> => {
      if (!loaders[id] || started.has(id)) return Promise.resolve();
      started.add(id);
      return loaders[id](modelOf(id))
        .then(refit(modelOf(id)))
        .catch(() => {});
    };
    // O aparelho em tela carrega primeiro. Os demais vêm em seguida, um por
    // vez, do mais leve ao mais pesado. No celular, em conexão lenta ou com
    // economia de dados, cada um só é baixado quando a pessoa abre a aba dele:
    // são 5 MB que a maioria das visitas pelo celular nunca chega a usar.
    const net = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    const frugal = touch || (!!net && (net.saveData === true || /(^|-)(2g|3g)$/.test(net.effectiveType ?? "")));
    // Abertura: espera o modelo detalhado do primeiro aparelho (ou 4 s, em
    // conexão lenta) e então roda uma vez. Com movimento reduzido, não roda.
    let seen = false;
    try {
      seen = sessionStorage.getItem(INTRO_SEEN_KEY) === "1";
    } catch {
      // armazenamento bloqueado: a abertura roda inteira
    }
    const intro = {
      state: (reduce ? "done" : "wait") as "wait" | "play" | "done",
      t: seen ? INTRO - 1.3 : 0,
      /** quadros desenhados antes de o tempo correr, para compilar os materiais */
      warm: 3,
      go: false,
      waited: 0,
      /** tempo desde que começou a rodar, para o palco surgir aos poucos */
      shown: 0,
    };
    // Os demais aparelhos só começam a baixar depois da abertura, para o
    // processamento deles não derrubar os quadros dela. Vêm um por vez.
    let restStarted = false;
    const loadRest = () => {
      if (restStarted || frugal || disposed) return;
      restStarted = true;
      ["ps5", "pc", "iphone", "controller"].reduce(
        (chain, id) => chain.then(() => (disposed ? undefined : ensure(id))),
        Promise.resolve() as Promise<void>,
      );
    };
    const endIntro = () => {
      if (intro.state === "done") return;
      intro.state = "done";
      try {
        sessionStorage.setItem(INTRO_SEEN_KEY, "1");
      } catch {
        // sem armazenamento, a abertura roda de novo na próxima página
      }
      loadRest();
      latest.current.onReady();
    };
    if (reduce) latest.current.onReady();
    const introTimer = window.setTimeout(() => (intro.go = true), 4000);
    ensure(first.deviceId).then(() => {
      intro.go = true;
      if (intro.state === "done") loadRest();
    });

    api.current = {
      setDevice: (id, view, dir) => {
        ensure(id);
        if (id === shownId && !s.pending) return;
        endIntro();
        s.pending = { id, view };
        s.dir = dir;
        s.phase = "out";
      },
      focus: (view) => {
        s.trx = rad(view[0]);
        // escolhe a volta mais curta até o ângulo pedido
        const target = rad(view[1]);
        const turns = Math.round((s.try - target) / (Math.PI * 2));
        s.try = target + turns * Math.PI * 2;
      },
    };

    // Tamanho e enquadramento. A câmera é posicionada a cada quadro.
    let fit = 13.2;
    /** desvio da câmera pelo mouse: alvo e valor suavizado */
    const look = { tx: 0, ty: 0, x: 0, y: 0 };
    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      fit = fitDist(w, h);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    // Acerto do raio: qual ponto corresponde à peça sob o cursor?
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const inv = new THREE.Matrix4();
    const hitAt = (clientX: number, clientY: number) => {
      if (!shown || s.phase !== "idle") return null;
      const r = canvas.getBoundingClientRect();
      ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      return (
        raycaster
          .intersectObject(shown.group, true)
          .find((h) => !h.object.userData.noPick && h.face) ?? null
      );
    };
    const pick = (clientX: number, clientY: number): string | null => {
      const hit = hitAt(clientX, clientY);
      if (!shown || !hit || !hit.face) return null;
      inv.copy(shown.group.matrixWorld).invert();
      const p = hit.point.clone().applyMatrix4(inv);
      const n = hit.face.normal
        .clone()
        .transformDirection(hit.object.matrixWorld)
        .transformDirection(inv);
      let best: string | null = null;
      const opened = s.ex > 0.5;
      // aberto, qualquer ponto do aparelho leva à peça mais próxima
      let bestD = opened ? Infinity : 2.6;
      for (const [id, a] of Object.entries(shown.anchors)) {
        const moved = opened && !!a.openPos;
        const sides = a.mirrorX && !moved ? [1, -1] : [1];
        const at = anchorPos(a);
        for (const sx of sides) {
          const facing = n.x * a.normal.x * sx + n.y * a.normal.y + n.z * a.normal.z;
          if (!moved && facing < 0.35) continue;
          const d = Math.hypot(p.x - at.x * sx, p.y - at.y, p.z - at.z);
          if (d < bestD) {
            bestD = d;
            best = id;
          }
        }
      }
      return best;
    };

    // Arrastar para girar; um toque/clique sem arrastar seleciona a peça.
    let drag: null | { x: number; y: number; rx: number; ry: number; moved: number } = null;
    const onDown = (e: PointerEvent) => {
      if (intro.state !== "done" || (e.target as HTMLElement).closest("button")) return;
      drag = { x: e.clientX, y: e.clientY, rx: s.trx, ry: s.try, moved: 0 };
      host.style.cursor = "grabbing";
    };
    const onMove = (e: PointerEvent) => {
      if (drag) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
        if (drag.moved > 4) {
          s.try = drag.ry + dx * 0.009;
          s.trx = clamp(drag.rx + dy * 0.006, -0.8, 0.8);
          latest.current.onInteract();
        }
        return;
      }
      if (e.pointerType !== "mouse") return;
      look.tx = (e.clientX / window.innerWidth) * 2 - 1;
      look.ty = (e.clientY / window.innerHeight) * 2 - 1;
      if (intro.state !== "done") return;
      if (!host.contains(e.target as Node) || (e.target as HTMLElement).closest("button")) return;
      const id = pick(e.clientX, e.clientY);
      host.style.cursor = id ? "pointer" : "grab";
      if (id && id !== s.hoverId) latest.current.onSelect(id, false);
      s.hoverId = id;
    };
    const onUp = (e: PointerEvent) => {
      if (!drag) return;
      const wasClick = drag.moved <= 4;
      drag = null;
      host.style.cursor = "grab";
      // clique no aparelho (sem arrastar): fechado, abre a vista explodida;
      // aberto, mostra o serviço da peça mais próxima do clique.
      // Para fechar, o botão "Fechar" do palco.
      if (wasClick && hitAt(e.clientX, e.clientY)) {
        latest.current.onInteract();
        if (s.ex < 0.05) latest.current.onToggleOpen();
        else if (s.ex > 0.95) {
          const id = pick(e.clientX, e.clientY);
          if (id) latest.current.onSelect(id, false);
        }
      }
    };
    host.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);

    // Só renderiza enquanto o palco está visível.
    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(host);

    const world = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const toCam = new THREE.Vector3();
    const clock = new THREE.Clock();
    let raf = 0;
    let time = 0;

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(clock.getDelta(), 0.25);
      if (!visible || document.hidden) return;
      tick(dt);
    };

    const tick = (dt: number) => {
      time += dt;

      // abertura: `it` é o tempo dela; depois de terminada vale infinito,
      // o que leva todas as curvas abaixo ao valor final
      if (intro.state === "wait") {
        intro.waited += dt;
        if (intro.go && --intro.warm < 0) intro.state = "play";
      } else if (intro.state === "play") {
        intro.t += Math.min(dt, 0.05);
        intro.shown += dt;
        if (intro.t >= INTRO) endIntro();
      }
      const playing = intro.state !== "done";
      const it = playing ? intro.t : Infinity;
      if (waitRef.current) {
        waitRef.current.style.opacity = intro.state === "wait" && intro.waited > 0.6 ? "1" : "0";
      }

      // troca de aparelho: sai para um lado, entra pelo outro
      if (s.phase === "out") {
        s.t -= dt / 0.24;
        if (s.t <= 0 && s.pending) {
          s.t = 0;
          show(s.pending.id);
          s.rx = s.trx = rad(s.pending.view[0]);
          s.ry = s.try = rad(s.pending.view[1]);
          s.ex = 0;
          s.pending = null;
          s.phase = "in";
        }
      } else if (s.phase === "in") {
        s.t += dt / 0.5;
        if (s.t >= 1) {
          s.t = 1;
          s.phase = "idle";
        }
      }
      const ease = s.t * s.t * (3 - 2 * s.t);
      const away = (s.phase === "out" ? -s.dir : s.phase === "in" ? s.dir : 0) * (1 - ease);

      const k = 1 - Math.exp(-dt * 7);
      s.rx += (s.trx - s.rx) * k;
      s.ry += (s.try - s.ry) * k;
      const sway = reduce ? 0 : Math.sin(time * 0.6) * 0.13;
      const bob = reduce ? 0 : Math.sin(time * 0.9) * 0.05;
      // a abertura chega girando e desacelera até o ângulo de repouso
      const turn = 1 - smoother(it / INTRO);
      pivot.rotation.set(
        s.rx + turn * rad(9),
        s.ry + sway + away * 1.1 - turn * turn * rad(150),
        0,
      );
      pivot.position.set(away * 2.4, bob, 0);
      // vista explodida: abre e fecha em ~1,2 s. Na abertura o aparelho
      // começa desmontado e as peças se encaixam uma a uma.
      const goal = latest.current.open && shown?.parts?.length ? 1 : 0;
      if (playing) {
        s.ex = 1 - smooth((it - 1.3) / 1.7);
      } else if (s.ex !== goal) {
        const step = reduce ? 1 : dt / 1.2;
        s.ex = goal > s.ex ? Math.min(goal, s.ex + step) : Math.max(goal, s.ex - step);
      }
      const ex = s.ex;
      if (shown) applyExplode(shown, ex);
      const wide = ex * ex * (3 - 2 * ex);

      pivot.scale.setScalar(
        (0.6 + 0.4 * ease) * (1 - (1 - (shown?.openScale ?? 0.84)) * wide),
      );
      const appear = intro.state === "wait" ? 0 : playing ? smooth(intro.shown / 0.5) : 1;
      canvas.style.opacity = String(ease * appear);

      // câmera: na abertura sai de perto e de baixo e recua até o
      // enquadramento; depois acompanha o mouse de leve, o que dá profundidade
      const back = smoother((it - 0.3) / 3.4);
      const follow = 1 - Math.exp(-dt * 3);
      look.x += (look.tx - look.x) * follow;
      look.y += (look.ty - look.y) * follow;
      const sx = reduce ? 0 : look.x * 0.55;
      const sy = reduce ? 0 : look.y * 0.3;
      camera.position.set(sx, lerp(-0.55, 0.25, back) - sy, fit * lerp(0.56, 1, back));
      camera.lookAt(0, -0.1, 0);

      // luz: começa só com as contraluzes da marca desenhando a silhueta;
      // a luz principal e o estúdio acendem enquanto as peças se encaixam
      const lit = smooth((it - 1.3) / 1.5);
      key.intensity = 1.5 * lit;
      scene.environmentIntensity = lerp(0.1, 0.85, smooth((it - 1) / 2));
      const rim = 90 * (1 + 1.3 * (1 - smooth((it - 1.8) / 1.8)));
      rimBlue.intensity = rimPurple.intensity = rim;
      (floor.material as THREE.ShadowMaterial).opacity = 0.45 * lit;
      contactMat.opacity = lit;
      if (!reduce) {
        // reflexos deslizando: o estúdio balança em torno do aparelho
        scene.environmentRotation.y = Math.sin(time * 0.13) * 0.7;
        const orbit = time * 0.22;
        rimBlue.position.set(-6 * Math.cos(orbit * 0.7) , 2 + Math.sin(orbit) * 1.2, -4 - 2 * Math.sin(orbit * 0.7));
        rimPurple.position.set(6 * Math.cos(orbit * 0.6 + 1), 3 + Math.cos(orbit * 0.8) * 1.2, -5 + 2 * Math.sin(orbit * 0.6 + 1));
        // feixe do scanner: uma passada na abertura e outra a cada 9 s
        const pass = playing ? (it - 1.6) / 1.7 : (time % 9) / 1.7;
        const on = pass > 0 && pass < 1;
        scan.intensity = on ? Math.sin(Math.PI * pass) * 80 : 0;
        if (on) scan.position.set(lerp(-7, 7, pass), 1.2, 6.5);
      }

      // piso: brilho respirando, base girando e a onda do encaixe
      const settle = smooth((it - 2.8) / 0.9);
      glowMat.opacity = settle * (reduce ? 1 : 0.86 + Math.sin(time * 1.1) * 0.14);
      dialMat.opacity = settle * 0.55;
      if (!reduce) dial.rotation.z = time * 0.12;
      const ring = clamp((it - 2.95) / 1, 0, 1);
      wave.visible = ring > 0 && ring < 1;
      if (wave.visible) {
        wave.scale.setScalar(0.4 + 3.4 * (1 - Math.pow(1 - ring, 3)));
        waveMat.opacity = (1 - ring) * 0.9;
      }

      // poeira: sobe devagar e reaparece embaixo
      moteMat.opacity = reduce ? 0 : 0.5 * smooth(it / 1.2);
      if (!reduce) {
        for (let i = 0; i < MOTES; i++) {
          const seed = moteSeed[i];
          motePos[i * 3] += Math.sin(time * 0.35 + seed * 40) * dt * 0.06;
          motePos[i * 3 + 1] += dt * (0.1 + seed * 0.16);
          if (motePos[i * 3 + 1] > 3.5) motePos[i * 3 + 1] = -3.5;
        }
        moteGeo.attributes.position.needsUpdate = true;
      }

      shown?.tick?.(reduce ? 0 : dt);

      // realces (só com o aparelho fechado)
      const { activeId } = latest.current;
      if (shown) {
        for (const [id, obj] of Object.entries(shown.highlights)) {
          obj.visible = id === activeId && s.ex < 0.05;
          if (obj.visible) {
            const m = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial;
            m.opacity = 0.75 + Math.sin(time * 4) * 0.25;
          }
        }
      }

      renderer.render(scene, camera);

      // pontos HTML acompanham as peças
      const w = host.clientWidth;
      const h = host.clientHeight;
      let labelSet = false;
      if (shown) {
        for (const [id, a] of Object.entries(shown.anchors)) {
          const el = dotRefs.current[id];
          if (!el) continue;
          const moved = !!a.openPos && s.ex > 0.5;
          world.copy(anchorPos(a)).addScaledVector(a.normal, moved ? 0 : 0.12);
          shown.group.localToWorld(world);
          normal.copy(a.normal).transformDirection(shown.group.matrixWorld);
          toCam.copy(camera.position).sub(world).normalize();
          const facing = moved || normal.dot(toCam) > 0.06;
          world.project(camera);
          const x = (world.x * 0.5 + 0.5) * w;
          const y = (-world.y * 0.5 + 0.5) * h;
          el.style.transform = `translate(${x}px, ${y}px)`;
          const settled = s.ex < 0.05 || s.ex > 0.95;
          const on = facing && settled && s.phase === "idle" && !playing;
          el.style.opacity = on ? "1" : "0";
          el.style.pointerEvents = on ? "auto" : "none";
          if (id === activeId && labelRef.current && s.phase === "idle") {
            const lx = clamp(x, 110, Math.max(110, w - 110));
            labelRef.current.style.transform = `translate(${lx}px, ${Math.max(58, y)}px)`;
            labelRef.current.style.opacity = "1";
            labelSet = true;
          }
        }
      }
      if (!labelSet && labelRef.current) labelRef.current.style.opacity = "0";
    };
    frame();
    // só em desenvolvimento: avança a cena quadro a quadro pelo console
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __stage: { tick, intro } });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      clearTimeout(introTimer);
      moteGeo.dispose();
      moteMat.dispose();
      ro.disconnect();
      io.disconnect();
      host.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      api.current = null;
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          for (const value of Object.values(m)) {
            if (value instanceof THREE.Texture) value.dispose();
          }
          m.dispose();
        }
      });
      for (const m of Object.values(built)) {
        m.group.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) mesh.geometry.dispose();
        });
      }
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    api.current?.setDevice(props.deviceId, props.view, props.direction);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.deviceId]);

  useEffect(() => {
    const id = props.focusKey.split(":")[0];
    const h = latest.current.hotspots.find((x) => x.id === id);
    if (h) api.current?.focus(h.view);
  }, [props.focusKey]);

  // ao abrir, gira para o ângulo que mostra as camadas; ao fechar, volta
  useEffect(() => {
    api.current?.focus(props.open ? latest.current.openView : latest.current.view);
  }, [props.open]);

  const active = props.hotspots.find((h) => h.id === props.activeId) ?? null;

  return (
    <div
      ref={hostRef}
      className="group/stage pointer-events-auto absolute inset-0 cursor-grab touch-pan-y select-none"
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="absolute inset-0 h-full w-full"
      />
      {/* enquanto o modelo do primeiro aparelho carrega */}
      <div
        ref={waitRef}
        aria-hidden="true"
        style={{ opacity: 0 }}
        className="pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-500"
      >
        <span className="size-10 animate-spin rounded-full border-2 border-line-strong border-t-brand-blueSoft" />
      </div>

      {props.hotspots.map((h) => (
        <button
          key={`${props.deviceId}-${h.id}`}
          ref={(el) => {
            dotRefs.current[h.id] = el;
          }}
          type="button"
          aria-label={h.title}
          onClick={() => props.onSelect(h.id, true)}
          onPointerEnter={(e) => e.pointerType === "mouse" && props.onSelect(h.id, false)}
          style={{ opacity: 0 }}
          className="group absolute left-0 top-0 z-10 -ml-[18px] -mt-[18px] flex size-9 items-center justify-center rounded-full transition-opacity duration-200 will-change-transform"
        >
          <span className="absolute inset-1 animate-ping rounded-full bg-brand-blueSoft/50 [animation-duration:2.2s]" />
          <span
            className={`relative block rounded-full border-2 border-white shadow-[0_0_14px_3px_rgba(63,162,255,0.9)] transition-all duration-200 ${
              props.activeId === h.id
                ? "size-5 bg-white"
                : "size-3.5 bg-brand-blue group-hover:size-5"
            }`}
          />
        </button>
      ))}

      <div
        ref={labelRef}
        style={{ opacity: 0 }}
        className="pointer-events-none absolute left-0 top-0 z-20 transition-opacity duration-200 will-change-transform"
      >
        <div className="-translate-x-1/2 -translate-y-[calc(100%+22px)] whitespace-nowrap rounded-full border border-white/25 bg-bg/85 px-3.5 py-1.5 text-xs font-medium text-white shadow-[0_8px_30px_-6px_rgba(22,139,255,0.7)] backdrop-blur sm:text-sm">
          {active?.title}
        </div>
      </div>
    </div>
  );
}
