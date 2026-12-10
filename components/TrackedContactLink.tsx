"use client";

import type { AnchorHTMLAttributes } from "react";

declare global {
  interface Window {
    dataLayer?: Record<string, unknown>[];
  }
}

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & {
  /** canal do link: conversa no WhatsApp (wa.me) ou ligação (tel:) */
  kind: "whatsapp" | "phone";
  /** seção da página onde o link está, enviada ao Tag Manager */
  location: string;
};

/**
 * Link de contato que avisa o Google Tag Manager a cada clique
 * (eventos `whatsapp_click` e `phone_click`). Todo link wa.me ou tel:
 * do site deve passar por aqui.
 */
export function TrackedContactLink({ kind, location, onClick, children, ...rest }: Props) {
  const external =
    kind === "whatsapp" ? { target: "_blank", rel: "noopener noreferrer" } : {};
  return (
    <a
      {...external}
      {...rest}
      onClick={(e) => {
        (window.dataLayer ??= []).push({
          event: kind === "whatsapp" ? "whatsapp_click" : "phone_click",
          link_location: location,
        });
        onClick?.(e);
      }}
    >
      {children}
    </a>
  );
}
