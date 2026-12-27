import { describe, expect, it } from "vitest";
import { vilaNovaRepairs } from "@/lib/vilanova-repair";
import { linkRepairNote } from "@/lib/vivo-repair";
import type { Link } from "@/lib/network.types";
import type { LinkStatus } from "@/lib/link-status";

const pops = ["sw-vilanova", "sw-juazeiro", "sw-sousa", "sw-picos", "padtec-vila-nova", "padtec-juazeiro", "dci-datacom-vilanova", "dci-datacom-picos"]
  .map((name, index) => ({ id: index + 1, name }));
const links: Link[] = [2, 3, 4].map((to_pop, index) => ({ id: index + 1, from_pop: 1, to_pop, distance_km: 40, zabbix_host: pops[to_pop - 1]!.name, zabbix_item: String(index + 1) }));
links.push({ ...links[0]!, id: 4, from_pop: 5, to_pop: 6, zabbix_host: "Padtec - Servidor", monitor_kind: "padtec_loss" });
links.push({ ...links[0]!, id: 5, from_pop: 7, to_pop: 8 });
const hosts = { "sw-vilanova": { pingDown: true }, "dci-datacom-vilanova": { pingDown: true } };
const down: Record<string, LinkStatus> = Object.fromEntries(links.map((l) => [String(l.id), { state: "down", message: "Porta caída" }]));

describe("Virtex somente quando Vila Nova isola", () => {
  it("indica Virtex nos trechos caídos SW e DWDM sem alterar estados ou cadastro", () => {
    const before = structuredClone({ links, hosts, down });
    expect(vilaNovaRepairs(links, pops, hosts, down)).toEqual({ "1": "Reparo Virtex", "2": "Reparo Virtex", "3": "Reparo Virtex", "4": "Reparo Virtex", "5": "Reparo Virtex" });
    expect({ links, hosts, down }).toEqual(before);
  });
  it.each(["up", "unknown", "degraded"] as const)("não indica isolamento com uma saída %s", (state) => {
    expect(vilaNovaRepairs(links, pops, hosts, { ...down, "2": { state, message: "Estado de teste" } })).toEqual({});
  });
  it("não trata queda individual, saída ausente ou não monitorada como isolamento", () => {
    expect(vilaNovaRepairs(links.slice(0, 1), pops, hosts, down)).toEqual({});
    expect(vilaNovaRepairs(links.filter((l) => l.id !== 3), pops, hosts, down)).toEqual({});
    expect(vilaNovaRepairs(links.map((l) => l.id === 3 ? { ...l, zabbix_item: "" } : l), pops, hosts, down)).toEqual({});
  });
  it("não atribui Virtex sem ping perdido confirmado dos dois equipamentos de Vila Nova", () => {
    expect(vilaNovaRepairs(links, pops, {}, down)).toEqual({});
    expect(vilaNovaRepairs(links, pops, { ...hosts, "sw-vilanova": {} }, down)).toEqual({});
    expect(vilaNovaRepairs(links, pops, { ...hosts, "dci-datacom-vilanova": { pingDown: false } }, down)).toEqual({});
  });
  it("respeita cabo paralelo e saída adicional ainda ativos", () => {
    const parallel = { ...links[0]!, id: 6 };
    expect(vilaNovaRepairs([...links, parallel], pops, hosts, { ...down, "6": { state: "up", message: "Porta ativa" } })).toEqual({});
    const extra = { ...parallel, to_pop: 9 };
    expect(vilaNovaRepairs([...links, extra], [...pops, { id: 9, name: "sw-outro" }], hosts, { ...down, "6": { state: "up", message: "Porta ativa" } })).toEqual({});
  });
  it("não atribui Virtex a outro trecho ou a DWDM normal/desconhecido", () => {
    const other = { ...links[0]!, id: 6, from_pop: 2, to_pop: 3 };
    expect(vilaNovaRepairs([...links, other], pops, hosts, { ...down, "4": { state: "up", message: "Porta ativa" }, "5": { state: "unknown", message: "Sem leitura" }, "6": { state: "down", message: "Porta caída" } })).toEqual({ "1": "Reparo Virtex", "2": "Reparo Virtex", "3": "Reparo Virtex" });
  });
  it("preserva observações e substitui o responsável anterior só durante o isolamento", () => {
    expect(linkRepairNote({ notes: "Line 2 · Reparo Tely" }, "Reparo Virtex")).toBe("Line 2 · Reparo Virtex");
    expect(linkRepairNote({ notes: "Line 2 · Reparo Tely" })).toBe("Line 2 · Reparo Tely");
  });
});