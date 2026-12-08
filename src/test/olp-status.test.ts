import { describe, expect, it } from "vitest";
import { olpStatus, olpItemIds } from "@/lib/olp-status";
const now = 1800000000000;
const it_ = (v: string) => ({ itemid: "1", key_: "k", lastvalue: v, lastclock: String(now / 1000), status: "0", state: "0", hosts: [{ host: "dci-datacom-brdigital" }] });
const s = (a: string, b: string) => olpStatus([it_(a), it_("-10"), it_(b), it_("-9")], "dci-datacom-brdigital", now).state;
describe("Proteção óptica Globenet × BR Digital", () => {
  it("duas rotas com luz fica ativa", () => expect(s("-7.95", "-8")).toBe("up"));
  it("só a Line 2 sem luz fica vermelha", () => expect(s("-7.95", "-40")).toBe("down"));
  it("só a Line 1 sem luz fica vermelha", () => expect(s("-40", "-8")).toBe("down"));
  it("duas rotas sem luz fica vermelha", () => expect(s("-40", "-40")).toBe("down"));
  it("leitura de outro host é desconhecida", () => expect(olpStatus([it_("-40"), it_("-10"), it_("-40"), it_("-9")], "outro", now).state).toBe("unknown"));
  it("rota única sem luz fica vermelha", () => expect(olpStatus([it_("-40"), it_("-10")], "dci-datacom-brdigital", now).state).toBe("down"));
  it("rota única com luz fica verde", () => expect(olpStatus([it_("-8"), it_("-10")], "dci-datacom-brdigital", now).state).toBe("up"));
  it("exige pares de itens", () => expect(olpItemIds("1,2,3")).toBeNull());
});
