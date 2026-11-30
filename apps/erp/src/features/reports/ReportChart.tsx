import {
  Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { formatChartValue, type ChartModel, type ChartPoint } from "./chartModel";

const BAR_COLOR = "#005bd5";
const NEGATIVE_COLOR = "#e11d48";

function compactFormatter(model: ChartModel): (value: number) => string {
  if (model.format === "currency") {
    const currency = new Intl.NumberFormat("es-AR", {
      style: "currency", currency: model.currency, notation: "compact", maximumFractionDigits: 1,
    });
    return (value) => currency.format(value);
  }
  const plain = new Intl.NumberFormat("es-AR", { notation: "compact", maximumFractionDigits: 1 });
  return (value) => (model.format === "percent" ? `${plain.format(value)}%` : plain.format(value));
}

function ChartTooltip({ active, payload, model }: {
  active?: boolean;
  payload?: Array<{ payload: ChartPoint }>;
  model: ChartModel;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="reports-chart-tooltip">
      <strong>{point.fullLabel}</strong>
      <div>{model.seriesLabel}: {formatChartValue(model, point.value)}</div>
    </div>
  );
}

export function ReportChart({ model }: { model: ChartModel }) {
  const format = compactFormatter(model);
  const hasNegative = model.points.some((point) => point.value < 0);
  return (
    <div className="flow-chart-container reports-chart" role="img" aria-label={`Gráfico de ${model.title}`}>
      <ResponsiveContainer width="100%" height={250}>
        <BarChart data={model.points} margin={{ top: 12, right: 12, left: 4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
          <XAxis dataKey="label" stroke="#64748b" fontSize={11} fontWeight={600} tickLine={false}
            axisLine={{ stroke: "#E2E8F0" }} dy={6} minTickGap={12} />
          <YAxis stroke="#94a3b8" fontSize={10} fontWeight={600} tickLine={false} axisLine={false}
            tickFormatter={format} width={68} />
          <Tooltip content={<ChartTooltip model={model} />} cursor={{ fill: "rgba(0, 91, 213, 0.06)" }} />
          {hasNegative && <ReferenceLine y={0} stroke="#cbd5e1" />}
          <Bar dataKey="value" name={model.seriesLabel} fill={BAR_COLOR} maxBarSize={36}
            radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {model.points.map((point, index) => (
              <Cell key={`${point.fullLabel}-${index}`} fill={point.value < 0 ? NEGATIVE_COLOR : BAR_COLOR} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
