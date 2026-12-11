const YEAR = 31536000;
const MONTH = 2592000;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    formats: ["image/avif", "image/webp"],
  },
  /**
   * Arquivos de /public saem por padrão com "max-age=0": o navegador pergunta
   * ao servidor a cada visita. Aqui eles passam a ficar guardados no aparelho.
   */
  async headers() {
    return [
      {
        // Modelos 3D: o endereço leva ?v=N (components/hero3d/assets.ts),
        // então podem ficar guardados por um ano.
        source: "/models/:file*",
        headers: [
          { key: "Cache-Control", value: `public, max-age=${YEAR}, immutable` },
        ],
      },
      {
        // Decodificador dos modelos e logomarcas: nome fixo, sem versão.
        // Um mês guardado; depois disso serve o antigo enquanto busca o novo.
        source: "/:dir(draco|brand)/:file*",
        headers: [
          {
            key: "Cache-Control",
            value: `public, max-age=${MONTH}, stale-while-revalidate=${YEAR}`,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
