import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CandeiasJacuipeCorrection from "@/components/CandeiasJacuipeCorrection";

const mocks = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("@/lib/network.functions", () => ({ connectConfirmedCandeiasJacuipe: mocks.connect }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

describe("Botão Candeias × Jacuipe", () => {
  beforeEach(() => mocks.connect.mockReset().mockResolvedValue({ added: 0, applied: 1, unchanged: 0 }));
  it("aplica somente a religação confirmada e atualiza os dados dos mapas", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    render(<QueryClientProvider client={queryClient}><CandeiasJacuipeCorrection /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Religar Candeias × Jacuipe · Line 2" }));
    await screen.findByText("Candeias × Jacuipe: 0 ligação criada · 1 monitoramento aplicado · 0 já estava correto. O mapa será atualizado.");
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(4));
    for (const queryKey of ["network", "zabbix", "attenuation", "outages"])
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [queryKey] });
  });
});
