import type { ReactNode } from "react";
import { Reveal } from "./Reveal";

type Props = {
  id?: string;
  eyebrow?: string;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  align?: "left" | "center";
};

export function Section({
  id,
  eyebrow,
  title,
  description,
  children,
  className,
  align = "center",
}: Props) {
  const alignCls = align === "center" ? "text-center items-center" : "text-left items-start";
  return (
    <section
      id={id}
      className={`relative py-16 sm:py-24 lg:py-28 ${className ?? ""}`}
      aria-labelledby={id ? `${id}-title` : undefined}
    >
      <div className="container">
        {(eyebrow || title || description) && (
          <header className={`mx-auto mb-10 sm:mb-14 flex max-w-3xl flex-col gap-4 ${alignCls}`}>
            {eyebrow && (
              <Reveal>
                <span className="eyebrow">{eyebrow}</span>
              </Reveal>
            )}
            {title && (
              <Reveal delay={0.07}>
                <h2
                  id={id ? `${id}-title` : undefined}
                  className="text-balance text-4xl font-semibold leading-[1.02] text-gradient sm:text-5xl lg:text-6xl"
                >
                  {title}
                </h2>
              </Reveal>
            )}
            {description && (
              <Reveal delay={0.14}>
                <p className="text-balance text-base text-text-muted sm:text-lg">
                  {description}
                </p>
              </Reveal>
            )}
          </header>
        )}
        {children}
      </div>
    </section>
  );
}
