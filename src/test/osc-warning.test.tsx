import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FSA_SERRINHA_OSC, oscLink, oscWarnings } from "@/lib/osc-warning";
import { linkVisualState, type InterfaceItem } from "@/lib/link-status";
import type { Network } from "@/lib/network.types";
import OscWarningsPanel from "@/components/OscWarningsPanel";

const now = 1_700_000_000_000;
const network: Network = {
  pops: [
    { id: 1, name: "padtec-fsa", city: "Feira", lat: -12, lng: -39, notes: "" },
    { id: 2, name: "padtec-serrinha", city: "Serrinha", lat: -11, lng: -40, notes: "" },
  ],
  links: [{ id: 3, from_pop: 1, to_pop: 2, zabbix_host: "Padtec - Servidor", zabbix_item: "168917", monitor_kind: "padtec_loss", optical_down_value: "1", distance_km: 0 }],
  channels: [],
};
const items = (values: string[]): InterfaceItem[] => FSA_SERRINHA_OSC.map((e, i) => ({
  itemid: e.itemid, key_: e.key, lastvalue: values[i]!, lastclock: String(now / 1000 - 10),
  status: "0", state: "0", hosts: [{ host: "Padtec - Servidor" }],
}));

describe("Aviso OSC independente da Line", () => {
  it("associa só as duas pontas Padtec confirmadas, inclusive sentido inverso", () => {
    expect(oscLink(network.links, network.pops)?.id).toBe(3);
    expect(oscLink([{ ...network.links[0]!, from_pop: 2, to_pop: 1 }], network.pops)?.id).toBe(3);
    expect(oscLink(network.links, network.pops.map((p) => ({ ...p, name: p.name.replace("padtec-", "eci-") })))).toBeUndefined();
    expect(oscLink([...network.links, { ...network.links[0]!, id: 4 }], network.pops)).toBeUndefined();
  });
  it("avisa quando uma ou ambas as pontas alarmam e retira após normalizar ambas", () => {
    for (const values of [["1", "0"], ["0", "1"], ["1", "1"]]) expect(oscWarnings(3, items(values), now)[0]?.state).toBe("down");
    expect(oscWarnings(3, items(["0", "0"]), now)).toEqual([]);
  });
  it("não trata ausência, erro ou leitura velha como normal", () => {
    expect(oscWarnings(3, [], now)[0]?.state).toBe("unknown");
    for (const patch of [{ status: "1" }, { state: "1" }, { lastclock: String(now / 1000 - 301) }, { lastvalue: "3" }, { key_: "cardPart2378_alarmDownSFP2.[7186]" }, { hosts: [{ host: "outro" }] }]) {
      const sample = items(["0", "0"]); sample[0] = { ...sample[0]!, ...patch };
      expect(oscWarnings(3, sample, now)[0]?.state).toBe("unknown");
    }
  });
  it("mantém a Line up com aviso separado sem vermelho ou cartão de rompimento", () => {
    const warnings = oscWarnings(3, items(["1", "1"]), now);
    const byLink = { "3": { state: "up" as const, message: "Line normal" } };
    expect(linkVisualState(network.links[0]!, { enabled: true, byLink })).toBe("up");
    const onFocus = vi.fn();
    const view = render(<OscWarningsPanel warnings={warnings} network={network} onFocus={onFocus} />);
    expect(view.getByText("OSC caído")).toBeVisible();
    expect(view.queryByText(/^Rompimentos/)).toBeNull();
    expect(view.container.querySelector(".text-destructive")).toBeNull();
    fireEvent.click(view.getByRole("button"));
    expect(onFocus).toHaveBeenCalledWith(-39.5, -11.5);
    expect(byLink["3"].state).toBe("up");
  });
});