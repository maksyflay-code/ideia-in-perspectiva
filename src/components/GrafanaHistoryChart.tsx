import { CartesianGrid, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import type { OpticalHistory } from "@/lib/grafana-summary";

const reading = (value: number) => `${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} dBm`;
const hour = (clock: number) => new Date(clock * 1000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export default function GrafanaHistoryChart({ history, item }: { history: OpticalHistory; item: string }) {
  const values = history.points.map((point) => point.value);
  const last = history.points[history.points.length - 1];
  if (!last) return null;
  const minimum = Math.min(...values), maximum = Math.max(...values);
  // A broad dBm scale keeps small real fluctuations from looking like full-scale drops.
  // Extend it for actual outliers rather than clipping or changing their values.
  const lower = Math.min(-30, Math.floor(minimum / 10) * 10);
  const upper = Math.max(-10, Math.ceil(maximum / 10) * 10);
  return <div className="mt-4 min-w-0">
    <div className="h-64 sm:h-72" role="img" aria-label={`Gráfico de potência de entrada de ${item}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={history.points} margin={{ top: 12, right: 16, bottom: 8, left: 0 }}>
          <CartesianGrid stroke="var(--border)" strokeOpacity={0.45} />
          <XAxis dataKey="clock" type="number" domain={[history.from, history.to]} tickFormatter={hour} tickCount={9} minTickGap={32} stroke="var(--muted-foreground)" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
          <YAxis type="number" domain={[lower, upper]} tickCount={(upper - lower) / 10 + 1} tickFormatter={(value: number) => `${value.toFixed(1)} dBm`} width={82} stroke="var(--muted-foreground)" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
          <Tooltip labelFormatter={(value) => new Date(Number(value) * 1000).toLocaleString("pt-BR")} formatter={(value: number) => [reading(value), "Potência de entrada"]} contentStyle={{ background: "var(--card)", borderColor: "var(--border)", color: "var(--foreground)", borderRadius: 6 }} />
          <Line type="linear" dataKey="value" stroke="var(--brand-light)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
    <div className="overflow-x-auto border-t pt-3">
      <table className="w-full text-left text-xs" aria-label="Resumo do sinal no histórico">
        <thead className="text-muted-foreground"><tr><th className="pb-2 font-normal">Porta</th><th className="px-3 pb-2 text-right font-normal">Último</th><th className="px-3 pb-2 text-right font-normal">Mínimo</th><th className="pl-3 pb-2 text-right font-normal">Máximo</th></tr></thead>
        <tbody><tr><td className="min-w-40 text-brand-light"><span className="mr-2 inline-block h-0.5 w-4 align-middle bg-brand-light" />{item}</td><td className="whitespace-nowrap px-3 text-right font-mono">{reading(last.value)}</td><td className="whitespace-nowrap px-3 text-right font-mono">{reading(minimum)}</td><td className="whitespace-nowrap pl-3 text-right font-mono">{reading(maximum)}</td></tr></tbody>
      </table>
    </div>
  </div>;
}