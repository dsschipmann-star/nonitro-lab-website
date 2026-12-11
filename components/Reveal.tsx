"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";

type Props = {
  children: ReactNode;
  /** atraso em segundos, para encadear vários blocos */
  delay?: number;
  className?: string;
};

/**
 * Bloco que sobe e aparece quando entra na tela, uma vez só. Sem desfoque:
 * ele fica reservado à entrada do hero, para não virar efeito repetido.
 */
export function Reveal({ children, delay = 0, className }: Props) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 22 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-70px" }}
      transition={{ duration: 0.6, delay, ease: [0.16, 1, 0.3, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
