import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Network } from "@/lib/network.types";

const run = vi.fn();
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => run }));
vi.mock("@/lib/network.functions", () => ({ manageDciOlp: {}, savePop: {} }));
const DciOlpAdmin = (await import("@/components/DciOlpAdmin")).default;
const host = "dci-datacom-jacobina";
const net: Network = { pops: [{ id: 1, name: host, city: "Jacobina", lat: 0, lng: 0, notes: "" }, { id: 2, name: "dci-datacom-irece", city: "Irecê", lat: 0, lng: 0, notes: "" }], links: [], channels: [] };
const viewPanel = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><DciOlpAdmin network={net} /></QueryClientProvider>);
beforeEach(() => run.mockReset());
describe("Botões DCI OLP", () => {
  it("cadastra o POP ausente com coordenadas informadas e volta à revisão sem salvar cabo", async () => {
    const missingHost = "dci-datacom-bonfim";
    const row = { host: missingHost, itemId: "194653", name: "OLP BONFIM JACOBINA", line: "1", slot: "1/4/1", status: { state: "up", message: "Line 1 com sinal" }, rxItemId: "194652", rx: -5.93, registered: [], sourceExists: false };
    run.mockResolvedValueOnce({ saved: null, review: { missing: [], rows: [row] } })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ saved: null, review: { missing: [], rows: [{ ...row, sourceExists: true }] } });
    const view = viewPanel();
    fireEvent.click(view.getByRole("button", { name: "Conferir demais DCI OLP" }));
    fireEvent.click(await view.findByRole("button", { name: `Cadastrar POP ${missingHost}` }));
    expect(view.getByLabelText("Nome técnico")).toHaveValue(missingHost);
    expect(view.getByLabelText("Latitude")).toHaveValue("");
    expect(view.getByLabelText("Longitude")).toHaveValue("");
    fireEvent.change(view.getByLabelText("Cidade"), { target: { value: "Cidade informada" } });
    fireEvent.change(view.getByLabelText("Latitude"), { target: { value: "-10,5" } });
    fireEvent.change(view.getByLabelText("Longitude"), { target: { value: "-40,2" } });
    fireEvent.click(view.getByRole("button", { name: "Salvar POP e continuar" }));
    await waitFor(() => expect(run).toHaveBeenCalledWith({ data: { name: missingHost, city: "Cidade informada", lat: -10.5, lng: -40.2, notes: "" } }));
    await waitFor(() => expect(run).toHaveBeenLastCalledWith({ data: { action: "review" } }));
    await waitFor(() => expect(view.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await view.findByRole("button", { name: "Salvar esta Line" })).toBeDisabled();
    expect(run).toHaveBeenCalledTimes(3);
  });
  it("botão dedicado cadastra apenas Jacobina Line 1 e mostra o resultado", async () => {
    run.mockResolvedValue({ review: null, saved: { linkId: 10, created: true, message: "Cabo cadastrado" } });
    const view = viewPanel();
    fireEvent.click(view.getByRole("button", { name: "Cadastrar Jacobina × Irecê · Line 1" }));
    expect(await view.findByText("Ligação 10 · Cabo cadastrado")).toBeVisible();
    expect(run).toHaveBeenCalledWith({ data: { action: "jacobina" } });
  });
  it("não oferece criar outro POP quando o nome já existe duplicado", async () => {
    run.mockResolvedValue({ saved: null, review: { missing: [], rows: [{ host, itemId: "194626", name: "OLP IRECE-CH31", line: "2", slot: "1/5/1", status: { state: "up", message: "Line 2 com sinal" }, rxItemId: "194624", rx: -1.78, registered: [], sourceExists: false }] } });
    const duplicate: Network = { ...net, pops: [...net.pops, { ...net.pops[0]!, id: 3 }] };
    const view = render(<QueryClientProvider client={new QueryClient()}><DciOlpAdmin network={duplicate} /></QueryClientProvider>);
    fireEvent.click(view.getByRole("button", { name: "Conferir demais DCI OLP" }));
    expect(await view.findByText("Existem POPs com este nome repetido. Corrija o cadastro na aba POPs antes de continuar.")).toBeVisible();
    expect(view.queryByRole("button", { name: `Cadastrar POP ${host}` })).not.toBeInTheDocument();
  });
  it("revisar não salva; destino, cabo e confirmação são obrigatórios", async () => {
    run.mockResolvedValue({ saved: null, review: { missing: [], rows: [{ host, itemId: "194626", name: "OLP IRECE-CH31", line: "2", slot: "1/5/1", status: { state: "up", message: "Line 2 com sinal" }, rxItemId: "194624", rx: -1.78, registered: [], sourceExists: true }] } });
    const view = viewPanel();
    fireEvent.click(view.getByRole("button", { name: "Conferir demais DCI OLP" }));
    const save = await view.findByRole("button", { name: "Salvar esta Line" });
    expect(save).toBeDisabled();
    expect(run).toHaveBeenCalledTimes(1);
    fireEvent.change(view.getByRole("combobox", { name: `Destino da Line 2 de ${host} OLP 1/5/1` }), { target: { value: "2" } });
    fireEvent.change(view.getByRole("combobox", { name: `Cabo da Line 2 de ${host} OLP 1/5/1` }), { target: { value: "new" } });
    expect(save).toBeDisabled();
    fireEvent.click(view.getByRole("checkbox"));
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(run).toHaveBeenLastCalledWith({ data: { action: "save", host, itemId: "194626", toPop: 2, confirmed: true } }));
  });
});