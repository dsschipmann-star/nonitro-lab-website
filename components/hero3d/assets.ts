/**
 * Endereços dos modelos 3D. Sem dependências, para poder ser importado também
 * pelo servidor (preload na página).
 *
 * Os arquivos em /public/models são servidos com cache de um ano (ver
 * next.config.mjs). Como o nome do arquivo não muda, é este número que faz o
 * navegador baixar de novo: AUMENTE-O sempre que trocar qualquer .glb.
 */
const MODELS_VERSION = 1;

export type ModelName = "ps5" | "parts" | "iphone" | "controller" | "pc";

export function modelUrl(name: ModelName) {
  return `/models/${name}.glb?v=${MODELS_VERSION}`;
}

/** Modelos do primeiro aparelho do hero: baixados junto com a página. */
export const FIRST_MODELS: ModelName[] = ["ps5", "parts"];
