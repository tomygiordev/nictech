import { useRef, type PointerEvent } from "react";

type Props = {
  value: number[];
  onChange?: (value: number[]) => void;
  readOnly?: boolean;
};

const points = Array.from({ length: 9 }, (_, index) => index + 1);
const coordinate = (point: number) => ({
  x: ((point - 1) % 3) * 48 + 24,
  y: Math.floor((point - 1) / 3) * 48 + 24,
});

export function PatternLock({ value, onChange, readOnly = false }: Props) {
  const drawing = useRef(false);
  const current = useRef(value);
  current.current = value;

  const addPoint = (point: number) => {
    if (readOnly || current.current.includes(point)) return;
    const next = [...current.current, point];
    current.current = next;
    onChange?.(next);
  };

  const handleMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drawing.current) return;
    const element = document.elementFromPoint(event.clientX, event.clientY);
    const button = element?.closest<HTMLElement>("[data-point]");
    const point = Number(button?.dataset.point);
    if (point) addPoint(point);
  };

  return (
    <div className="repair-pattern">
      <div
        className="repair-pattern__grid"
        role="group"
        aria-label="Patrón de desbloqueo"
        onPointerDown={() => {
          drawing.current = true;
        }}
        onPointerMove={handleMove}
        onPointerUp={() => {
          drawing.current = false;
        }}
        onPointerCancel={() => {
          drawing.current = false;
        }}
      >
        <svg className="repair-pattern__lines" viewBox="0 0 144 144" aria-hidden="true">
          {value.slice(1).map((point, index) => {
            const from = coordinate(value[index]);
            const to = coordinate(point);
            return <line key={point} x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
          })}
        </svg>
        {points.map((point) => {
          const order = value.indexOf(point);
          return (
            <button
              key={point}
              type="button"
              className={`repair-pattern__point${order >= 0 ? " is-selected" : ""}`}
              aria-label={`Punto ${point}`}
              aria-pressed={order >= 0}
              data-point={point}
              disabled={readOnly}
              onPointerDown={() => addPoint(point)}
              onClick={(event) => {
                if (event.detail === 0) addPoint(point);
              }}
            >
              <span className="repair-pattern__dot" />
              {order >= 0 && <span className="repair-pattern__number">{order + 1}</span>}
            </button>
          );
        })}
      </div>
      <div className="repair-pattern__meta">
        <span>Secuencia: {value.join("-") || "Sin puntos"}</span>
        {!readOnly && (
          <button type="button" className="btn-ghost" onClick={() => onChange?.([])}>
            Borrar
          </button>
        )}
      </div>
    </div>
  );
}
