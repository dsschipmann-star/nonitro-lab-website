"use client";

import { useEffect } from "react";

/**
 * Luz que segue o mouse nos cartões marcados com a classe `spot`.
 * Um único ouvinte na janela grava a posição do cursor, relativa ao
 * cartão sob ele, nas variáveis CSS --mx e --my; o desenho fica no
 * globals.css. Não renderiza nada.
 */
export function Spotlight() {
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const card = (e.target as Element | null)?.closest?.<HTMLElement>(".spot");
      if (!card) return;
      const box = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - box.left}px`);
      card.style.setProperty("--my", `${e.clientY - box.top}px`);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  return null;
}
