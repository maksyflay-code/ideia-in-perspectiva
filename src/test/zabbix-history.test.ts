import { describe, expect, it } from "vitest";
import { zabbixFrontendUrl, zabbixRxHistoryUrl } from "@/lib/zabbix-history";

describe("Acesso ao Rx no Zabbix", () => {
  it("abre somente o item óptico selecionado nas últimas 48 horas", () => {
    const url = new URL(zabbixRxHistoryUrl("https://monitor.test/zabbix", "9001")!);
    expect(url.pathname).toBe("/zabbix/history.php");
    expect(url.searchParams.getAll("itemids[]")).toEqual(["9001"]);
    expect(url.searchParams.get("action")).toBe("showgraph");
    expect(url.searchParams.get("from")).toBe("now-2d");
    expect(url.searchParams.get("to")).toBe("now");
  });
  it("remove credenciais e parâmetros privados da configuração", () => {
    expect(zabbixFrontendUrl("https://user:private@monitor.test/zabbix/api_jsonrpc.php?token=private#secret"))
      .toBe("https://monitor.test/zabbix/");
  });
  it.each([undefined, "", "javascript:alert(1)", "not-a-url"])("não inventa acesso sem endereço válido: %s", (base) => {
    expect(zabbixRxHistoryUrl(base, "9001")).toBeNull();
  });
  it.each(["", "9001,9002", "../1"])("não usa um item ausente ou inválido: %s", (id) => {
    expect(zabbixRxHistoryUrl("https://monitor.test", id)).toBeNull();
  });
});
