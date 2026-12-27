import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import OutagesPanel from "@/components/OutagesPanel";
import type { Network } from "@/lib/network.types";
import type { OutagesResult } from "@/lib/outages";

const network: Network = {
  pops: [
    { id: 1, name: "sw-capimgrosso", city: "Capim Grosso", lat: -11, lng: -40, notes: "" },
    { id: 2, name: "sw-mairi", city: "Mairi", lat: -12, lng: -41, notes: "" },
  ],
  links: [{ id: 50, from_pop: 1, to_pop: 2, distance_km: 40, zabbix_host: "sw-capimgrosso", zabbix_item: "94500" }],
  channels: [],
};
const data: OutagesResult = {
  active: [],
  recovered: [{
    id: 1, linkId: 50, startedAt: 1000, recoveredAt: 1200, startExact: true, recoveryExact: true, message: "Porta caída",
    before: { rx: -14, clock: 900 }, after: { rx: -11, clock: 1199 }, threshold: -20,
    host: "sw-capimgrosso", port: "Interface MAIRI1-3", ports: [],
  }],
};

describe("Navegação pelos rompimentos", () => {
  it("mostra Virtex no incidente de isolamento sem duplicar o responsável anterior", () => {
    const net = { ...network, links: [{ ...network.links[0]!, notes: "Line 2 · Reparo Tely" }] };
    const view = render(<OutagesPanel data={{ active: [{ ...data.recovered[0]!, recoveredAt: null }], recovered: [] }} network={net} repairByLink={{ "50": "Reparo Virtex" }} onFocus={vi.fn()} />);
    expect(view.getByText("Line 2 · Reparo Virtex")).toBeVisible();
    expect(view.queryByText(/Reparo Tely/)).toBeNull();
  });
  it("mostra Tely no cabo via Vivo sem a indicação antiga de Voanet", () => {
    const outage = { ...data.recovered[0]!, recoveredAt: null };
    const net = { ...network, links: [{ ...network.links[0]!, notes: "Via Vivo · Reparo Voanet" }] };
    const view = render(<OutagesPanel data={{ active: [outage], recovered: [] }} network={net} repairByLink={{ "50": "Reparo Tely" }} onFocus={vi.fn()} />);
    expect(view.getByText("Via Vivo · Reparo Tely")).toBeVisible();
    expect(view.queryByText(/Voanet/)).toBeNull();
  });
  it("limita aos cinco reparos mais recentes sem limitar rompimentos ativos", () => {
    const repairs = Array.from({ length: 8 }, (_, i) => ({ ...data.recovered[0]!, id: i + 1, recoveredAt: 1200 + i }));
    const view = render(<OutagesPanel data={{ active: [{ ...repairs[0]!, id: 20, recoveredAt: null }], recovered: repairs }} network={network} recoveredLimit={5} onFocus={vi.fn()} />);
    expect(view.getAllByRole("button")).toHaveLength(6);
    expect(view.getAllByText(/Normalizado em/)).toHaveLength(5);
    expect(view.getByText(/Desde/)).toBeVisible();
  });
  it("mostra os demais reparos na aba exclusiva sem os rompimentos", () => {
    const repairs = Array.from({ length: 8 }, (_, i) => ({ ...data.recovered[0]!, id: i + 1, recoveredAt: 1200 + i }));
    const view = render(<OutagesPanel data={{ active: [{ ...repairs[0]!, id: 20, recoveredAt: null }], recovered: repairs }} network={network} repairsOnly onFocus={vi.fn()} />);
    expect(view.getAllByRole("button")).toHaveLength(8);
    expect(view.queryByText(/Desde/)).toBeNull();
  });
  it("leva ao trecho exato do reparo selecionado", () => {
    const onFocus = vi.fn();
    const view = render(<OutagesPanel data={data} network={network} onFocus={onFocus} />);
    fireEvent.click(view.getByRole("button"));
    expect(onFocus).toHaveBeenCalledWith(-40.5, -11.5);
  });

  it("mostra antes e depois de MAIRI1, MAIRI2 e MAIRI3 separadamente", () => {
    const recovered = data.recovered[0]!;
    const ports = ["MAIRI1", "MAIRI2", "MAIRI3"].map((port, index) => ({
      rxItemId: String(9000 + index), host: "sw-capimgrosso", port: `Interface ${port}`, threshold: -20,
      before: { rx: -15 - index, clock: 900 }, after: { rx: -11 - index, clock: 1199 },
    }));
    const view = render(<OutagesPanel data={{ active: [], recovered: [{ ...recovered, ports }] }} network={network} onFocus={vi.fn()} />);
    for (const port of ["Interface MAIRI1", "Interface MAIRI2", "Interface MAIRI3"]) {
      expect(view.getByTitle(port)).toBeVisible();
    }
    expect(view.getAllByText("Antes da falha")).toHaveLength(3);
    expect(view.getAllByText("Depois do reparo")).toHaveLength(3);
    expect(view.getByText("-15,00 dBm")).toBeVisible();
    expect(view.getByText("-13,00 dBm")).toBeVisible();
    expect(view.getByText(/Normalizado em/)).toBeVisible();
  });

  it.each([
    ["eci-serrinha", "eci-valente"],
    ["sw-pataiba", "sw-satirodias"],
  ])("abre o Rx de %s e %s sem mover o mapa ou usar o item de status", (firstHost, secondHost) => {
    const onFocus = vi.fn();
    const ports = [firstHost, secondHost].map((host, index) => ({
      rxItemId: String(9000 + index), host, port: "OSC osc100-u2/0 · Rx Power",
      threshold: null, before: { rx: -22.1, clock: 900 }, after: { rx: -20.2, clock: 1200 },
    }));
    const view = render(<OutagesPanel data={{ ...data, zabbixUrl: "https://monitor.test/zabbix", recovered: [{ ...data.recovered[0]!, ports }] }} network={network} onFocus={onFocus} />);
    for (const [index, port] of ports.entries()) {
      const link = view.getByRole("link", { name: `Ver Rx no Zabbix: ${port.host} · ${port.port} (nova aba)` });
      expect(new URL(link.getAttribute("href")!).searchParams.getAll("itemids[]")).toEqual([String(9000 + index)]);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link.closest("button")).toBeNull();
      fireEvent.click(link);
    }
    expect(onFocus).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button"));
    expect(onFocus).toHaveBeenCalledWith(-40.5, -11.5);
  });

  it("mantém cartões antigos sem inventar o item Rx", () => {
    const view = render(<OutagesPanel data={{ ...data, zabbixUrl: "https://monitor.test" }} network={network} onFocus={vi.fn()} />);
    expect(view.queryByRole("link")).toBeNull();
    expect(view.getByText("-14,00 dBm")).toBeVisible();
  });

  it("não apresenta a detecção do mapa como horário real do evento", () => {
    const outage = { ...data.recovered[0]!, recoveredAt: null, startExact: false, recoveryExact: false };
    const view = render(<OutagesPanel data={{ active: [outage], recovered: [] }} network={network} onFocus={vi.fn()} />);
    expect(view.getByText(/Detectado pelo mapa em/)).toBeVisible();
    expect(view.queryByText(/Desde/)).toBeNull();
  });
});


describe("Comparação máximo anterior × último atual", () => {
  it.each([
    [-20, -20.23, "Piorou 0,23 dB"],
    [-20, -17, "Melhorou 3,00 dB"],
    [-20, -20, "Manteve igual 0,00 dB"],
  ])("compara %s com %s, sem usar a normalização salva", (before, current, text) => {
    const outage = data.recovered[0]!;
    const port = { rxItemId: "99480", host: "eci-valente", port: "OSC osc100-u2/0", threshold: null,
      beforeIsMaximum: true, before: { rx: before, clock: 900 }, after: { rx: -12, clock: 1200 }, current: { rx: current, clock: 1500 } };
    const view = render(<OutagesPanel data={{ active: [], recovered: [{ ...outage, ports: [port] }] }} network={network} onFocus={vi.fn()} />);
    expect(view.getByText(text)).toBeVisible();
    expect(view.getByText("Máximo antes · 48 horas")).toBeVisible();
    expect(view.getByText("Último atual")).toBeVisible();
    expect(view.queryByText("-12,00 dBm")).toBeNull();
  });
  it("atual indisponível não mostra melhora com o sinal antigo", () => {
    const outage = data.recovered[0]!;
    const port = { rxItemId: "99480", host: "eci-valente", port: "OSC osc100-u2/0", threshold: null,
      before: { rx: -20, clock: 900 }, after: { rx: -12, clock: 1200 }, current: null };
    const view = render(<OutagesPanel data={{ active: [], recovered: [{ ...outage, ports: [port] }] }} network={network} onFocus={vi.fn()} />);
    expect(view.getByText("Sem leitura atual")).toBeVisible();
    expect(view.queryByText(/Melhorou/)).toBeNull();
    expect(view.queryByText("-12,00 dBm")).toBeNull();
  });
});
