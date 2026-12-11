"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Plus } from "lucide-react";
import { Section } from "./Section";
import { siteConfig } from "@/lib/site-config";

type QA = { q: string; a: React.ReactNode };

const faqs: QA[] = [
  {
    q: "A Nonitro Lab possui atendimento presencial?",
    a: (
      <>
        Não. Nosso laboratório opera sem atendimento presencial ao público.
        Todo o processo — da primeira conversa à devolução — é organizado
        digitalmente, pelo WhatsApp, com logística de envio ou coleta
        previamente combinada.
      </>
    ),
  },
  {
    q: "Vocês fazem atendimento a domicílio?",
    a: (
      <>
        Sim. No atendimento a domicílio, o técnico vai até você para o
        diagnóstico e os serviços que podem ser feitos no local. No leva e
        traz, buscamos o aparelho, consertamos no laboratório e devolvemos.
        Atendemos {siteConfig.serviceCities.slice(0, -1).join(", ")} e{" "}
        {siteConfig.serviceCities.at(-1)}.
      </>
    ),
  },
  {
    q: "Vocês oferecem suporte técnico remoto?",
    a: (
      <>
        Não. Trabalhamos com reparo físico de aparelhos. Não oferecemos
        suporte técnico remoto nem acesso remoto ao seu dispositivo.
      </>
    ),
  },
  {
    q: "Como envio meu aparelho para conserto?",
    a: (
      <>
        Entre em contato pelo WhatsApp informando o equipamento e o defeito.
        Nossa equipe orienta o procedimento de envio ou coleta mais adequado
        ao seu caso. Para condições específicas de logística, consulte a
        equipe antes do envio.
      </>
    ),
  },
  {
    q: "O orçamento é gratuito?",
    a: (
      <>
        Sim. O diagnóstico é grátis e você só paga se aprovar o orçamento.
      </>
    ),
  },
  {
    q: "Quanto tempo demora um reparo?",
    a: (
      <>
        O prazo depende do tipo de equipamento, do defeito identificado e da
        disponibilidade de peças. Após o diagnóstico, informamos a previsão
        de conclusão junto do orçamento.
      </>
    ),
  },
  {
    q: "Quanto tempo leva a troca de tela?",
    a: (
      <>
        Em 1 hora na maioria dos modelos, quando a peça está disponível. Se
        precisarmos encomendar, informamos o prazo no orçamento.
      </>
    ),
  },
  {
    q: "Vocês consertam PS5, PS4 e Xbox?",
    a: (
      <>
        Sim. Consertamos PS5, PS4 e Xbox: troca de HDMI, console que não
        liga ou está sem imagem, superaquecimento, limpeza e troca de pasta
        térmica, reparo de placa e conserto de controles, inclusive drift no
        analógico. Fazemos leva e traz do seu console em São José e Grande
        Florianópolis.
      </>
    ),
  },
  {
    q: "Quais equipamentos vocês consertam?",
    a: (
      <>
        Atendemos smartphones, computadores, notebooks e consoles
        (PlayStation e Xbox), incluindo serviços de diagnóstico, troca de
        peças, upgrades e manutenção preventiva. Em caso de dúvida sobre o
        seu modelo, consulte a equipe.
      </>
    ),
  },
  {
    q: "Os serviços possuem garantia?",
    a: (
      <>
        Sim, 90 dias em todos os serviços, informada por escrito.
      </>
    ),
  },
  {
    q: "Posso acompanhar o andamento do conserto?",
    a: (
      <>
        Sim. O acompanhamento é feito pelo WhatsApp: você recebe atualizações
        das etapas de recebimento, diagnóstico, reparo e devolução em um
        canal direto com a equipe.
      </>
    ),
  },
  {
    q: "Quais formas de pagamento são aceitas?",
    a: (
      <>
        As formas de pagamento aceitas são informadas junto do orçamento.
        Para confirmar as opções disponíveis para o seu caso, fale com a
        equipe pelo WhatsApp.
      </>
    ),
  },
];

export function Faq() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <Section
      id="duvidas"
      eyebrow="Dúvidas frequentes"
      title="Respostas diretas para quem vai nos enviar um equipamento."
      description="Se a sua dúvida não estiver aqui, fale com a nossa equipe pelo WhatsApp."
    >
      <div className="mx-auto max-w-3xl divide-y divide-line rounded-2xl border border-line bg-bg-surface/50">
        {faqs.map((item, i) => {
          const isOpen = open === i;
          return (
            <div key={item.q}>
              <h3>
                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? null : i)}
                  aria-expanded={isOpen}
                  aria-controls={`faq-panel-${i}`}
                  id={`faq-trigger-${i}`}
                  className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left transition-colors hover:bg-bg-raised/40 sm:gap-4 sm:px-6 sm:py-5"
                >
                  <span className="text-sm font-medium text-text sm:text-lg">
                    {item.q}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-line bg-bg-raised/60 text-text-muted transition-transform duration-300 ${
                      isOpen ? "rotate-45 text-brand-blueSoft" : ""
                    }`}
                  >
                    <Plus className="size-4" />
                  </span>
                </button>
              </h3>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    id={`faq-panel-${i}`}
                    role="region"
                    aria-labelledby={`faq-trigger-${i}`}
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <div className="px-4 pb-5 pr-6 text-sm leading-relaxed text-text-muted sm:px-6 sm:pb-6 sm:pr-8 sm:text-base">
                      {item.a}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </Section>
  );
}
