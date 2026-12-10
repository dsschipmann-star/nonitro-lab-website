import { House, Truck, MapPin, MessageCircle, Phone } from "lucide-react";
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
          <div key={o.title} className="surface-card">
            <div className="inline-flex size-11 items-center justify-center rounded-xl bg-bg-raised text-brand-purpleSoft ring-1 ring-inset ring-brand-purple/30">
              <o.icon className="size-5" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-lg font-semibold text-text">{o.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-text-muted">{o.text}</p>
          </div>
        ))}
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
