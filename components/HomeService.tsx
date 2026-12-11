import { House, Truck, MapPin, MessageCircle, Phone, Wrench } from "lucide-react";
import { Section } from "./Section";
import { TrackedContactLink } from "./TrackedContactLink";
import { siteConfig } from "@/lib/site-config";
import { phoneHref, whatsappLink, whatsappMessages } from "@/lib/whatsapp";

const options = [
  {
    icon: House,
    title: "Atendimento a domicílio",
    text: "O técnico vai até você para fazer o diagnóstico e os serviços que podem ser concluídos no local.",
  },
  {
    icon: Truck,
    title: "Leva e traz",
    text: "Buscamos o aparelho no seu endereço, consertamos no laboratório e devolvemos pronto.",
  },
];

/** Atendimento a domicílio e leva e traz, com as cidades atendidas. */
export function HomeService() {
  const { serviceCities, contact } = siteConfig;
  return (
    <Section
      id="domicilio"
      eyebrow="Sem sair de casa"
      title="Atendimento a domicílio e leva e traz."
      description="Você escolhe: o técnico vai até você ou nós buscamos e devolvemos o aparelho."
    >
      <div className="mx-auto grid max-w-4xl grid-cols-1 gap-4 md:grid-cols-2">
        {options.map((o) => (
          <div key={o.title} className="surface-card spot">
            <div className="inline-flex size-11 items-center justify-center rounded-xl bg-bg-raised text-brand-purpleSoft ring-1 ring-inset ring-brand-purple/30">
              <o.icon className="size-5" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-lg font-semibold text-text">{o.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-text-muted">{o.text}</p>
          </div>
        ))}
      </div>

      {/* O caminho do aparelho: vai ao laboratório e volta, sem parar */}
      <div
        aria-hidden="true"
        className="mx-auto mt-7 flex max-w-4xl items-center gap-3 px-1 text-[11px] font-medium uppercase tracking-[0.16em] text-text-muted sm:gap-4 sm:text-xs"
      >
        <span className="flex shrink-0 items-center gap-2">
          <House className="size-4 text-brand-blueSoft" />
          Seu endereço
        </span>
        <span className="relative h-px flex-1 bg-[repeating-linear-gradient(90deg,rgba(255,255,255,0.28)_0_6px,transparent_6px_13px)]">
          <span className="absolute inset-0 animate-shuttle">
            <span className="absolute left-0 top-1/2 -ml-1.5 -mt-1.5 size-3 rounded-full bg-brand-gradient shadow-[0_0_16px_4px_rgba(63,162,255,0.75)]" />
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          Laboratório
          <Wrench className="size-4 text-brand-purpleSoft" />
        </span>
      </div>

      <div className="mx-auto mt-8 max-w-4xl text-center">
        <p className="flex items-center justify-center gap-2 text-sm font-medium text-text">
          <MapPin className="size-4 text-brand-blueSoft" aria-hidden="true" />
          Cidades atendidas
        </p>
        <ul className="mt-3 flex flex-wrap justify-center gap-2">
          {serviceCities.map((city) => (
            <li
              key={city}
              className="rounded-full border border-line bg-bg-surface/70 px-3.5 py-1.5 text-sm text-text-muted"
            >
              {city}
            </li>
          ))}
        </ul>

        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <TrackedContactLink
            kind="whatsapp"
            location="domicilio"
            href={whatsappLink(whatsappMessages.homeService)}
            className="btn-primary w-full sm:w-auto"
          >
            <MessageCircle className="size-4" aria-hidden="true" />
            Agendar pelo WhatsApp
          </TrackedContactLink>
          <TrackedContactLink
            kind="phone"
            location="domicilio"
            href={phoneHref}
            className="btn-ghost w-full sm:w-auto"
          >
            <Phone className="size-4" aria-hidden="true" />
            Ligar {contact.phoneDisplay}
          </TrackedContactLink>
        </div>
      </div>
    </Section>
  );
}
