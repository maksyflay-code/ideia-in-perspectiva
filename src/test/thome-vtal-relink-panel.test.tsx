import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const run = vi.fn();
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => run }));
vi.mock("@/lib/network.functions", () => ({ relinkThomeVtal: {} }));

const ThomeVtalRelink = (await import("@/components/ThomeVtalRelink")).default;

const renderPanel = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><ThomeVtalRelink /></QueryClientProvider>);
};

describe("Cartão Thomé × Vtal no Admin", () => {
  it("mostra quais pontos parecidos o mapa já tem quando a ponta falta", async () => {
    run.mockResolvedValue({
      updated: 0,
      row: {
        linkId: null,
        state: "blocked" as const,
        reason: "Cadastre exatamente dci-datacom-thome e dci-datacom-vtal1 no mapa. No mapa agora: dci-datacom-thome: Thomé (pop 5) | dci-datacom-vtal1: dci-datacom-vtal (pop 6)",
        items: [],
        seen: [],
      },
    });
    const view = renderPanel();
    fireEvent.click(view.getByRole("button", { name: "Conferir Thomé × Vtal" }));
    expect(await view.findByText(/No mapa agora: dci-datacom-thome: Thomé \(pop 5\)/)).toBeVisible();
    expect(view.queryByRole("button", { name: "Religar Thomé × Vtal" })).toBeNull();
  });
});
