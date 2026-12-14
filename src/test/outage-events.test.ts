import { describe, expect, it } from "vitest";
import { matchOutageEvents, type ZabbixOutageEvent } from "@/lib/outages";

const problem: ZabbixOutageEvent = { eventid: "800", objectid: "700", clock: "820", value: "1", r_eventid: "0" };

describe("Horários reais dos eventos Zabbix", () => {
  it("usa o problema ainda ativo, não o horário em que o mapa consultou", () => {
    expect(matchOutageEvents([problem], 1000, null)).toEqual({
      startedAt: 820, startEventId: "800", recoveredAt: null, recoveryEventId: "",
    });
  });

  it("relaciona a recuperação ao problema pelo ID do evento", () => {
    const recovered = { ...problem, r_eventid: "900" };
    const recovery: ZabbixOutageEvent = { eventid: "900", objectid: "700", clock: "1150", value: "0", r_eventid: "0" };
    expect(matchOutageEvents([recovery, recovered], 1000, 1200)).toEqual({
      startedAt: 820, startEventId: "800", recoveredAt: 1150, recoveryEventId: "900",
    });
  });

  it("não mistura a recuperação de outra porta", () => {
    const otherProblem = { ...problem, eventid: "801", objectid: "701", clock: "830", r_eventid: "901" };
    const otherRecovery: ZabbixOutageEvent = { eventid: "901", objectid: "701", clock: "1100", value: "0", r_eventid: "0" };
    const expectedRecovery: ZabbixOutageEvent = { eventid: "900", objectid: "700", clock: "1150", value: "0", r_eventid: "0" };
    expect(matchOutageEvents([otherRecovery, otherProblem, expectedRecovery, { ...problem, r_eventid: "900" }], 1000, 1200)).toMatchObject({
      startedAt: 820, recoveredAt: 1150,
    });
  });

  it("deixa a origem como detecção quando não encontra evento real", () => {
    expect(matchOutageEvents([], 1000, null)).toEqual({ startedAt: null, startEventId: "", recoveredAt: null, recoveryEventId: "" });
  });
});
