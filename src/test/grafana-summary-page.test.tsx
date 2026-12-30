import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
const nav = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options, useSearch: () => ({ port: "1" }), useNavigate: () => nav }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useSuspenseQuery: () => ({ data: { updatedAt: 1000, error: "", rows: [
    { id: "1", family: "Padtec", host: "Padtec - Servidor", item: "PINHOES Pin SFP 1", title: "PINHOES", itemid: "21", state: "reading", value: -24, clock: 1000, comparison: { state: "improved", delta: 1, baseline: { value: -25, clock: 100 } } },
    { id: "2", family: "Padtec", host: "Padtec - Servidor", item: "PINHOES Pin SFP 2", title: "PINHOES", itemid: "22", state: "no-light", value: -40, clock: 1000 },
  ] }, isFetching: false, refetch: vi.fn() }),
  useQuery: () => ({ data: { from: 100, to: 1000, points: [{ clock: 100, value: -25 }, { clock: 1000, value: -24 }], error: "", partial: false }, refetch: vi.fn() }),
  queryOptions: (o: unknown) => o,
}));
vi.mock("recharts", () => ({ ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, LineChart: () => <div>Gráfico</div>, Line: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null, CartesianGrid: () => null }));
import { Route } from "@/routes/resumo-grafana";
describe("Resumo Grafana com leituras", () => {
  it("mostra portas separadas, valores reais e histórico selecionado", () => {
    const Page = (Route as unknown as { options: { component: () => React.ReactNode } }).options.component;
    render(<Page />);
    expect(screen.getByText("-24,00")).toBeInTheDocument();
    expect(screen.getByText("-40,00")).toBeInTheDocument();
    expect(screen.getByText("48 horas · Melhorou 1,00 dB")).toBeInTheDocument();
    expect(screen.getByText("48 horas · Sem comparação")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Histórico da porta" })).toBeInTheDocument();
    expect(screen.getByText(/2 amostras reais/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^ECI$/ }));
    expect(nav).toHaveBeenCalled();
  });

  it("abre o histórico logo abaixo do cartão clicado, não no fim da página", () => {
    const Page = (Route as unknown as { options: { component: () => React.ReactNode } }).options.component;
    const { container } = render(<Page />);
    const nodes = Array.from(container.querySelectorAll("article, section[aria-label='Histórico da porta']"));
    expect(nodes).toHaveLength(3);
    expect(nodes[1]?.getAttribute("aria-label")).toBe("Histórico da porta");
  });
});
