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
import { Reveal } from "./Reveal";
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

/** tempo entre um item da lista acender e o seguinte, em segundos */
const SCAN_STEP = 0.8;

/**
 * Conserto de videogame: serviços de console e controle, com leva e traz.
 * Texto de um lado e a lista do outro; os itens acendem em sequência,
 * como uma vistoria de bancada passando por cada ponto.
 */
export function ConsoleRepair() {
  return (
    <Section id="videogame">
      <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
        <Reveal className="text-center lg:text-left">
          <span className="eyebrow">Consoles e controles</span>
          <h2
            id="videogame-title"
            className="mt-4 text-balance text-4xl font-semibold leading-[1.02] text-gradient sm:text-5xl lg:text-6xl"
          >
            Conserto de videogame em São José.
          </h2>
          <p className="mt-4 text-balance text-base text-text-muted sm:text-lg">
            PlayStation, Xbox e controles, com diagnóstico grátis e garantia
            de 90 dias.
          </p>
          <p className="mt-6 text-balance text-sm font-medium text-text sm:text-base">
            <Truck
              className="mr-2 inline size-4 align-[-0.15em] text-brand-blueSoft"
              aria-hidden="true"
            />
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
        </Reveal>

        <Reveal delay={0.12}>
          <ul className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-bg-surface/60 shadow-card backdrop-blur-sm">
            {items.map((item, i) => (
              <li
                key={item.text}
                className="flex items-center gap-4 px-4 py-3.5 text-sm text-text transition-colors duration-200 hover:bg-bg-raised/50 sm:px-6 sm:py-4 sm:text-base"
              >
                <span className="relative inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-bg-raised text-brand-purpleSoft ring-1 ring-inset ring-brand-purple/30">
                  <span
                    aria-hidden="true"
                    style={{ animationDelay: `${i * SCAN_STEP}s` }}
                    className="absolute inset-0 animate-scan bg-brand-gradient opacity-0"
                  />
                  <item.icon className="relative size-[18px] text-white/90" aria-hidden="true" />
                </span>
                {item.text}
              </li>
            ))}
          </ul>
        </Reveal>
      </div>
    </Section>
  );
}
