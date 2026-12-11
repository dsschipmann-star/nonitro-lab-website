import {
  Cable,
  Cpu,
  Fan,
  Gamepad2,
  Joystick,
  MessageCircle,
  PowerOff,
  Thermometer,
  Truck,
} from "lucide-react";
import { Section } from "./Section";
import { TrackedContactLink } from "./TrackedContactLink";
import { whatsappLink, whatsappMessages } from "@/lib/whatsapp";

const items = [
  { icon: Gamepad2, text: "Conserto de PS5, PS4 e Xbox" },
  { icon: Cable, text: "Troca de HDMI" },
  { icon: PowerOff, text: "Console que não liga ou está sem imagem" },
  { icon: Thermometer, text: "Superaquecimento" },
  { icon: Fan, text: "Limpeza e troca de pasta térmica" },
  { icon: Cpu, text: "Reparo de placa" },
  { icon: Joystick, text: "Conserto de controles, inclusive drift no analógico" },
];

/** Conserto de videogame: serviços de console e controle, com leva e traz. */
export function ConsoleRepair() {
  return (
    <Section
      id="videogame"
      eyebrow="Consoles e controles"
      title="Conserto de videogame em São José."
      description="PlayStation, Xbox e controles, com diagnóstico grátis e garantia de 90 dias."
    >
      <ul className="mx-auto grid max-w-4xl grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <li
            key={item.text}
            className="flex items-center gap-3 rounded-2xl border border-line bg-bg-surface/70 px-4 py-3.5 text-sm text-text sm:text-base"
          >
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-bg-raised text-brand-purpleSoft ring-1 ring-inset ring-brand-purple/30">
              <item.icon className="size-4" aria-hidden="true" />
            </span>
            {item.text}
          </li>
        ))}
      </ul>

      <div className="mx-auto mt-8 max-w-4xl text-center">
        <p className="flex items-center justify-center gap-2 text-balance text-sm font-medium text-text sm:text-base">
          <Truck className="size-4 shrink-0 text-brand-blueSoft" aria-hidden="true" />
          Leva e traz do seu console em São José e Grande Florianópolis.
        </p>
        <TrackedContactLink
          kind="whatsapp"
          location="videogame"
          href={whatsappLink(whatsappMessages.console)}
          className="btn-primary mt-6 w-full sm:w-auto"
        >
          <MessageCircle className="size-4" aria-hidden="true" />
          Orçar conserto do meu console
        </TrackedContactLink>
      </div>
    </Section>
  );
}
