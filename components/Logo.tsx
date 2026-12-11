import { siteConfig } from "@/lib/site-config";

type Variant = "mark" | "horizontal" | "stacked";

type Props = {
  variant?: Variant;
  className?: string;
  /** Altura em CSS (ex.: "2.25rem"). Opcional — cada variante tem um default. */
  height?: string;
};

/**
 * Logomarca oficial da Nonitro Lab, recortada da arte entregue pelo cliente
 * (sem redesenho): o N facetado com os quatro pontos, o letreiro prateado
 * NONITRO e o LAB em degradê.
 *
 *   • /brand/nonitro-mark.webp      — só o N (135×120)
 *   • /brand/nonitro-wordmark.webp  — NONITRO + LAB (351×80)
 *   • /brand/nonitro-logo.webp      — assinatura completa empilhada (653×480)
 *
 * Variantes:
 *   • "mark"       → só o N
 *   • "horizontal" → N + letreiro lado a lado (barras estreitas, como o topo)
 *   • "stacked"    → assinatura oficial completa, com a linha de serviços
 */
export function Logo({ variant = "mark", className = "", height }: Props) {
  if (variant === "stacked") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/brand/nonitro-logo.webp"
        alt={siteConfig.name}
        width={653}
        height={480}
        className={`block w-auto shrink-0 ${className}`}
        style={{ height: height ?? "8rem" }}
      />
    );
  }

  const h = height ?? "2.25rem";
  const mark = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/nonitro-mark.webp"
      alt={variant === "mark" ? siteConfig.name : ""}
      width={135}
      height={120}
      className={`block w-auto shrink-0 ${variant === "mark" ? className : ""}`}
      style={{ height: h }}
    />
  );
  if (variant === "mark") return mark;

  return (
    <span
      className={`inline-flex items-center ${className}`}
      aria-label={siteConfig.name}
      role="img"
      style={{ gap: `calc(${h} * 0.3)` }}
    >
      {mark}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/nonitro-wordmark.webp"
        alt=""
        width={351}
        height={80}
        className="block w-auto shrink-0"
        style={{ height: `calc(${h} * 0.7)` }}
      />
    </span>
  );
}
