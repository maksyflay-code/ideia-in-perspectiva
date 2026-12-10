import { describe, expect, it } from "vitest";
import { spvlStatus } from "@/lib/link-status";
import { isMonitored, monitorLabel } from "@/lib/alarm-triage";
import type { Link } from "@/lib/network.types";
const now = 1_700_000_000_000;
const it0 = (v: string, key = "cardPart2378_alarmDownSFP1.[7171]") => ({ itemid: "1", key_: key, lastvalue: v, lastclock: String(now / 1000 - 10), status: "0", state: "0", hosts: [{ host: "Padtec - Servidor" }] });
describe("spvlStatus", () => {
  it("fica vermelho se qualquer ponta alarmar", () => expect(spvlStatus([it0("0"), it0("1")], now).state).toBe("down"));
  it("verde com as duas pontas sem alarme", () => expect(spvlStatus([it0("0"), it0("0")], now).state).toBe("up"));
  it("desconhecido com leitura velha", () => expect(spvlStatus([{ ...it0("0"), lastclock: String(now / 1000 - 900) }], now).state).toBe("unknown"));
  it("SPVL sem resposta nas pontas fica vermelho", () => expect(spvlStatus([it0("1", "cardPart2378_alarmSpvlTimeout.[5414]"), it0("1", "cardPart2378_alarmSpvlTimeout.[5415]")], now).state).toBe("down"));
  it("ignora item que não é alarme de SFP", () => expect(spvlStatus([it0("1", "cardPart2378_PinSFP1.[7171]")], now).state).toBe("unknown"));
});

const spvlLink: Link = { id: 1, from_pop: 6, to_pop: 7, distance_km: 40, zabbix_host: "Padtec - Servidor", zabbix_item: "141497,141473", monitor_kind: "padtec_spvl" };
describe("Leitura do monitoramento SPVL", () => {
  it("conta como ligação monitorada", () => expect(isMonitored(spvlLink)).toBe(true));
  it("é nomeada como canal de supervisão, não como porta", () => expect(monitorLabel(spvlLink)).toBe("Canal de supervisão Padtec (SPVL)"));
});
