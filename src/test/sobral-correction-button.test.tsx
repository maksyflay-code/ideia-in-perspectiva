import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SobralCorrection from "@/components/SobralCorrection";

const mocks = vi.hoisted(() => ({ apply: vi.fn() }));
vi.mock("@/lib/network.functions", () => ({ applySobralCorrections: mocks.apply }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

describe("Botão de correções de Sobral e Picos", () => {
  beforeEach(() => mocks.apply.mockReset().mockResolvedValue({ updated: 3, unchanged: 0 }));

  it("aplica a ação e atualiza os dados usados pelo Admin e pelos mapas", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    render(<QueryClientProvider client={queryClient}><SobralCorrection /></QueryClientProvider>);

    fireEvent.click(screen.getByRole("button", { name: "Aplicar correções de Sobral e Picos" }));

    await screen.findByText("3 ligação(ões) atualizada(s) · 0 já estava(m) correta(s). O mapa será atualizado.");
    expect(mocks.apply).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
    for (const queryKey of ["network", "zabbix", "attenuation", "outages"])
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [queryKey] });
  });
});
