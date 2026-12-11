"use client";

import {
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  useVelocity,
} from "framer-motion";

const words = [
  "Celulares",
  "Notebooks",
  "Computadores",
  "PlayStation",
  "Xbox",
  "Controles",
];

/**
 * Faixa de texto gigante em movimento contínuo, só decorativa.
 * Ela reage à rolagem: quanto mais rápido a página rola, mais as letras
 * inclinam e a faixa adianta ou atrasa.
 */
export function Marquee() {
  const reduce = useReducedMotion();
  const { scrollY } = useScroll();
  const speed = useSpring(useVelocity(scrollY), { stiffness: 260, damping: 46 });
  const skewX = useTransform(speed, [-2600, 2600], [9, -9], { clamp: true });
  const x = useTransform(speed, [-2600, 2600], [70, -70], { clamp: true });

  const row = (
    <div className="flex shrink-0 items-center">
      {words.map((w, i) => (
        <span key={w} className="flex items-center">
          <span
            className={`px-6 font-display text-[clamp(3rem,9vw,7.5rem)] font-semibold leading-none tracking-tight sm:px-10 ${
              i % 2 === 0
                ? "text-gradient"
                : "text-transparent [-webkit-text-stroke:1px_rgba(255,255,255,0.35)]"
            }`}
          >
            {w}
          </span>
          <span className="block size-3 rotate-45 bg-brand-gradient sm:size-4" />
        </span>
      ))}
    </div>
  );

  return (
    <div
      aria-hidden="true"
      className="relative overflow-hidden border-y border-line py-8 sm:py-10 [mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)]"
    >
      <motion.div style={reduce ? undefined : { skewX, x }}>
        <div className="flex w-max animate-marquee">
          {row}
          {row}
        </div>
      </motion.div>
    </div>
  );
}
