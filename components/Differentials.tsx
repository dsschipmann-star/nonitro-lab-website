"use client";

import { motion } from "framer-motion";
import {
  Clock,
  Eye,
  MessagesSquare,
  Wrench,
  SearchCheck,
  ShieldCheck,
  Truck,
} from "lucide-react";
import { Section } from "./Section";

const differentials = [
  {
    icon: Eye,
    title: "Transparência do início ao fim",
    text: "Etapas de recebimento, orçamento, reparo, envio e documentação fiscal registradas e compartilhadas por WhatsApp.",
  },
  {
    icon: MessagesSquare,
    title: "Atendimento organizado",
    text: "Comunicação digital, com acompanhamento das etapas do serviço em canal direto com a equipe.",
  },
  {
    icon: Wrench,
    title: "Conhecimento técnico",
    text: "Atuação especializada em diferentes categorias de eletrônicos — do smartphone ao console.",
  },
  {
    icon: ShieldCheck,
    title: "Garantia de serviço",
    text: "Todos os serviços têm garantia de 90 dias, informada por escrito no orçamento.",
  },
  {
    icon: SearchCheck,
    title: "Diagnóstico grátis",
    text: "Avaliamos seu aparelho sem custo. Você só paga se aprovar o orçamento.",
  },
  {
    icon: Clock,
    title: "Troca de tela em 1 hora",
    text: "Na maioria dos modelos, quando a peça está disponível em estoque.",
  },
  {
    icon: Truck,
    title: "Comodidade",
    text: "Atendimento a domicílio ou leva e traz: o técnico vai até você, ou buscamos e devolvemos o aparelho no endereço combinado.",
  },
];

export function Differentials() {
  return (
    <Section
      id="diferenciais"
      eyebrow="Diferenciais"
      title="Processo técnico, comunicação clara."
      description="Operamos como um laboratório técnico: cada equipamento recebe um protocolo próprio, acompanhado por canal direto do começo ao fim."
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {differentials.map((d, i) => {
          // o primeiro e o último ocupam duas colunas: quebra a grade
          // uniforme e fecha as linhas sem cartão sobrando
          const wide = i === 0 || i === differentials.length - 1;
          return (
          <motion.div
            key={d.title}
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{
              duration: 0.55,
              delay: i * 0.05,
              ease: [0.22, 1, 0.36, 1],
            }}
            className={`surface-card spot ${
              wide
                ? `sm:flex sm:items-center sm:gap-6 sm:p-8 lg:col-span-2 ${i === 0 ? "md:col-span-2" : ""}`
                : ""
            }`}
          >
            <div
              className={`inline-flex shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${
                wide
                  ? "size-14 bg-brand-gradient text-white ring-white/20 shadow-[0_14px_34px_-12px_rgba(22,139,255,0.7)]"
                  : "size-11 bg-bg-raised text-brand-purpleSoft ring-brand-purple/30"
              }`}
            >
              <d.icon className={wide ? "size-6" : "size-5"} aria-hidden="true" />
            </div>
            <div className={wide ? "mt-4 sm:mt-0" : "mt-4"}>
              <h3 className={`font-semibold text-text ${wide ? "text-xl sm:text-2xl" : "text-lg"}`}>
                {d.title}
              </h3>
              <p className={`mt-2 leading-relaxed text-text-muted ${wide ? "max-w-xl text-sm sm:text-base" : "text-sm"}`}>
                {d.text}
              </p>
            </div>
          </motion.div>
          );
        })}
      </div>
      <p className="mx-auto mt-8 max-w-2xl text-balance text-center text-sm leading-relaxed text-text-muted">
        Trabalhamos com reparo físico de aparelhos. Não oferecemos suporte
        técnico remoto nem acesso remoto ao seu dispositivo.
      </p>
    </Section>
  );
}
