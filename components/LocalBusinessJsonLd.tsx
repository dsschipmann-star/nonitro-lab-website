import { siteConfig } from "@/lib/site-config";

/**
 * Dados estruturados Schema.org — LocalBusiness.
 *
 * Mantém apenas os campos que podemos afirmar com segurança sobre a
 * Nonitro Lab. Rua e CEP entram quando preenchidos em `siteConfig.company`.
 * A nota das avaliações é a mesma exibida na seção de depoimentos.
 */
export function LocalBusinessJsonLd() {
  const { name, description, url, location, contact, reviews, company, serviceCities } =
    siteConfig;

  const payload: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name,
    description,
    url,
    telephone: `+${contact.phoneNumber}`,
    areaServed: serviceCities.map((city) => ({
      "@type": "City",
      name: city,
      containedInPlace: { "@type": "AdministrativeArea", name: location.state },
    })),
    address: {
      "@type": "PostalAddress",
      ...(company.street && { streetAddress: company.street }),
      ...(company.postalCode && { postalCode: company.postalCode }),
      addressLocality: location.city,
      addressRegion: location.state,
      addressCountry: location.country,
    },
  };

  if (contact.whatsappNumber) {
    payload.contactPoint = [
      {
        "@type": "ContactPoint",
        contactType: "customer service",
        telephone: `+${contact.whatsappNumber.replace(/\D/g, "")}`,
        availableLanguage: ["pt-BR"],
        contactOption: "WhatsApp",
      },
    ];
  }

  const sameAs: string[] = [];
  if (contact.instagramHandle) {
    sameAs.push(
      `https://instagram.com/${contact.instagramHandle.replace(/^@/, "")}`,
    );
  }
  if (contact.facebookUrl) {
    sameAs.push(contact.facebookUrl);
  }
  if (sameAs.length > 0) {
    payload.sameAs = sameAs;
  }

  if (reviews.count > 0) {
    payload.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: reviews.average.toFixed(1),
      reviewCount: reviews.count,
      bestRating: "5",
      worstRating: "1",
    };
  }

  return (
    <script
      type="application/ld+json"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: JSON.stringify(payload) }}
    />
  );
}
