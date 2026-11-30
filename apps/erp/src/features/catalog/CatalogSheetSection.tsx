import { useId, type ReactNode } from "react";

interface Props {
  title: string;
  wide?: boolean;
  action?: ReactNode;
  hint?: string;
  children: ReactNode;
}

/** Tarjeta con título para agrupar los campos de la ficha de producto. */
export function CatalogSheetSection({ title, wide, action, hint, children }: Props) {
  const titleId = useId();
  return (
    <section
      className={`catalog-card${wide ? " catalog-card--wide" : ""}`}
      aria-labelledby={titleId}
    >
      <div className="catalog-card__header">
        <h4 id={titleId} className="catalog-card__title">
          {title}
        </h4>
        {action}
      </div>
      {hint && <p className="catalog-card__hint">{hint}</p>}
      {children}
    </section>
  );
}
