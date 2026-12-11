"use client";

import { useRef } from "react";
import {
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionValue,
} from "framer-motion";
import { MessageCircle } from "lucide-react";
import { whatsappLink, whatsappMessages } from "@/lib/whatsapp";
import { TrackedContactLink } from "./TrackedContactLink";

const HEADLINE = ["Seu", "equipamento", "merece", "um", "cuidado", "especializado."];
/** A partir desta palavra o título usa o degradê da marca. */
const ACCENT_FROM = 4;

/** Palavra que acende conforme o título atravessa a tela. */
function Word({
  i,
  progress,
  still,
}: {
  i: number;
  progress: MotionValue<number>;
  still: boolean;
}) {
  const n = HEADLINE.length;
  const lit = useTransform(progress, [i / n - 0.1, i / n + 0.05], [0.15, 1]);
  return (
    <motion.span
      style={{ opacity: still ? 1 : lit }}
      className={
        i >= ACCENT_FROM
          ? "inline-block bg-brand-gradient bg-clip-text text-transparent"
          : "inline-block"
      }
    >
      {HEADLINE[i]}
    </motion.span>
  );
}

export function FinalCta() {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const still = useReducedMotion() ?? false;
  const { scrollYProgress } = useScroll({
    target: titleRef,
    offset: ["start 0.9", "start 0.4"],
  });

  return (
    <section
      aria-labelledby="cta-title"
      className="relative overflow-hidden py-16 sm:py-24 lg:py-32"
    >
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute left-1/2 top-1/2 h-[520px] w-[760px] -translate-x-1/2 -translate-y-1/2">
          <div className="size-full animate-aurora-slow rounded-full bg-brand-purple/20 blur-[120px]" />
        </div>
        <div className="absolute left-1/4 top-1/3 h-[300px] w-[300px] animate-aurora rounded-full bg-brand-blue/20 blur-[100px]" />
      </div>

      <div className="container">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-100px" }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="beam-border relative mx-auto max-w-4xl overflow-hidden rounded-3xl border border-line bg-gradient-to-br from-bg-surface via-bg-raised to-bg-surface p-6 text-center shadow-card sm:p-10 lg:p-16"
        >
          <h2
            ref={titleRef}
            id="cta-title"
            className="text-balance text-[1.75rem] font-semibold leading-tight text-text sm:text-4xl lg:text-5xl"
          >
            {HEADLINE.map((word, i) => (
              <span key={word}>
                <Word i={i} progress={scrollYProgress} still={still} />
                {i < HEADLINE.length - 1 ? " " : ""}
              </span>
            ))}
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-balance text-base text-text-muted sm:mt-5 sm:text-lg">
            Conte com a Nonitro Lab para diagnosticar e reparar seu
            equipamento com atenção, transparência e responsabilidade.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:mt-10 sm:flex-row">
            <TrackedContactLink
              kind="whatsapp"
              location="cta-final"
              href={whatsappLink(whatsappMessages.specialist)}
              className="btn-primary w-full sm:w-auto"
            >
              <MessageCircle className="size-4" aria-hidden="true" />
              Conversar com um especialista
            </TrackedContactLink>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
