import { Header } from "@/components/Header";
import { Hero } from "@/components/Hero";
import { Services } from "@/components/Services";
import { ConsoleRepair } from "@/components/ConsoleRepair";
import { HomeService } from "@/components/HomeService";
import { Differentials } from "@/components/Differentials";
import { HowItWorks } from "@/components/HowItWorks";
import { Testimonials } from "@/components/Testimonials";
import { Faq } from "@/components/Faq";
import { FinalCta } from "@/components/FinalCta";
import { Marquee } from "@/components/Marquee";
import { Footer } from "@/components/Footer";
import { SocialDock } from "@/components/SocialDock";
import { Spotlight } from "@/components/Spotlight";
import { LocalBusinessJsonLd } from "@/components/LocalBusinessJsonLd";
import { FIRST_MODELS, modelUrl } from "@/components/hero3d/assets";

export default function HomePage() {
  return (
    <>
      <LocalBusinessJsonLd />
      {/* Os modelos do primeiro aparelho começam a baixar junto com a página,
          sem esperar o JavaScript do palco 3D. */}
      {FIRST_MODELS.map((name) => (
        <link
          key={name}
          rel="preload"
          as="fetch"
          crossOrigin="anonymous"
          href={modelUrl(name)}
        />
      ))}
      <div aria-hidden="true" className="scroll-progress" />
      <Header />
      <main id="inicio" className="overflow-x-clip">
        <Hero />
        <Marquee />
        <Services />
        <ConsoleRepair />
        <HomeService />
        <Differentials />
        <HowItWorks />
        <Testimonials />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
      <SocialDock />
      <Spotlight />
    </>
  );
}
