import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

let loader: GLTFLoader | undefined;

/**
 * Carregador único dos modelos. A malha dos arquivos vem comprimida (Draco),
 * o que corta o download para menos da metade; o decodificador fica em
 * /public/draco e só é baixado quando o primeiro modelo chega.
 */
export function gltfLoader() {
  if (!loader) {
    const draco = new DRACOLoader().setDecoderPath("/draco/");
    loader = new GLTFLoader().setDRACOLoader(draco);
  }
  return loader;
}
