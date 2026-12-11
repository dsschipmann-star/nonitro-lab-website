import * as THREE from "three";

/**
 * Ambiente de estúdio de produto para os reflexos: sala escura com caixas
 * de luz retangulares (softboxes), como numa foto de catálogo. Os painéis
 * largos dão reflexos nítidos em vidro e plástico brilhante, e a sala
 * escura mantém o contraste nas bordas do aparelho.
 */
export function createStudioEnvironment() {
  const scene = new THREE.Scene();
  const disposables: { dispose: () => void }[] = [];

  const room = new THREE.Mesh(
    new THREE.BoxGeometry(24, 16, 24),
    new THREE.MeshBasicMaterial({ color: 0x05070b, side: THREE.BackSide }),
  );
  scene.add(room);
  disposables.push(room.geometry, room.material);

  /** painel luminoso virado para o centro; `power` passa de 1 (luz HDR) */
  const panel = (
    w: number,
    h: number,
    pos: [number, number, number],
    color: number,
    power: number,
  ) => {
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    material.color.set(color).multiplyScalar(power);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    mesh.position.set(...pos);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
    disposables.push(mesh.geometry, material);
  };

  // luz principal: caixa grande acima e à frente
  panel(9, 6, [3, 7, 6], 0xffffff, 9);
  // preenchimento largo e fraco pela esquerda
  panel(5, 8, [-9, 2, 4], 0xdfeaff, 3.2);
  // faixas de recorte atrás, nas cores da marca
  panel(1.4, 9, [-7, 2, -8], 0x4da3ff, 14);
  panel(1.4, 9, [7.5, 2.5, -7], 0xb86bff, 14);
  // faixa fina de cima, que desenha as arestas superiores
  panel(10, 1, [0, 7.8, -3], 0xffffff, 10);
  // rebatedor baixo, para a parte de baixo não ficar preta
  panel(12, 4, [0, -6, 5], 0x8fa6c8, 0.9);

  return {
    scene,
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}
