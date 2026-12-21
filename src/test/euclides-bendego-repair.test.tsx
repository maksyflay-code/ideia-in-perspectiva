import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { applyDefaultLinkNotes, type Db } from "@/server/db.server";
import LinkMonitorFields, { parseMonitorKind } from "@/components/LinkMonitorFields";

async function memoryDb(): Promise<Db> {
  const mod = "node:sqlite";
  const { DatabaseSync } = (await import(/* @vite-ignore */ mod)) as { DatabaseSync: new (p: string) => Db };
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE pops (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    CREATE TABLE links (id INTEGER PRIMARY KEY AUTOINCREMENT, from_pop INTEGER NOT NULL, to_pop INTEGER NOT NULL, notes TEXT NOT NULL DEFAULT '');
  `);
  return db;
}

describe("Reparo LEAR em padtec-euclides ↔ padtec-bendego", () => {
  it("preenche Reparo LEAR quando a observação está vazia, sem sobrescrever edições nem outros trechos", async () => {
    const db = await memoryDb();
    db.prepare("INSERT INTO pops (name) VALUES (?)").run("padtec-euclides");
    db.prepare("INSERT INTO pops (name) VALUES (?)").run("padtec-bendego");
    db.prepare("INSERT INTO pops (name) VALUES (?)").run("padtec-uaua");
    db.prepare("INSERT INTO links (from_pop, to_pop, notes) VALUES (?,?,?)").run(1, 2, "");
    db.prepare("INSERT INTO links (from_pop, to_pop, notes) VALUES (?,?,?)").run(2, 3, "");

    applyDefaultLinkNotes(db);
    const rows = db.prepare("SELECT id, notes FROM links ORDER BY id").all() as { id: number; notes: string }[];
    expect(rows).toEqual([
      { id: 1, notes: "Reparo LEAR" },
      { id: 2, notes: "" },
    ]);

    db.prepare("UPDATE links SET notes = 'Reparo LEAR · Equipe 2' WHERE id = 1").run();
    applyDefaultLinkNotes(db);
    const afterEdit = db.prepare("SELECT notes FROM links WHERE id = 1").get() as { notes: string };
    expect(afterEdit.notes).toBe("Reparo LEAR · Equipe 2");
  });

  it("funciona também quando o trecho está cadastrado no sentido inverso", async () => {
    const db = await memoryDb();
    db.prepare("INSERT INTO pops (name) VALUES (?)").run("padtec-bendego");
    db.prepare("INSERT INTO pops (name) VALUES (?)").run("padtec-euclides");
    db.prepare("INSERT INTO links (from_pop, to_pop, notes) VALUES (?,?,?)").run(1, 2, "   ");

    applyDefaultLinkNotes(db);
    const row = db.prepare("SELECT notes FROM links WHERE id = 1").get() as { notes: string };
    expect(row.notes).toBe("Reparo LEAR");
  });
});

describe("Edição de ligação preserva o tipo de monitoramento", () => {
  it("mantém olp_power e interface_group explícitos sem reinterpretar vírgulas", () => {
    expect(parseMonitorKind("olp_power")).toBe("olp_power");
    expect(parseMonitorKind("interface_group")).toBe("interface_group");
    expect(parseMonitorKind("padtec_spvl")).toBe("padtec_spvl");
    expect(parseMonitorKind("desconhecido")).toBe("interface");

    const olp = render(
      <LinkMonitorFields
        link={{ id: 1, from_pop: 1, to_pop: 2, distance_km: 10, zabbix_host: "dci-datacom-brdigital", zabbix_item: "161759,161757", monitor_kind: "olp_power", notes: "Line 1 · Reparo ProveNet" }}
      />,
    );
    expect((olp.getByLabelText("Monitoramento") as HTMLSelectElement).value).toBe("olp_power");
    expect((olp.getByLabelText(/proteção óptica/i) as HTMLInputElement).value).toBe("161759,161757");
    olp.unmount();

    const group = render(
      <LinkMonitorFields
        link={{ id: 2, from_pop: 1, to_pop: 2, distance_km: 40, zabbix_host: "sw-capimgrosso", zabbix_item: "94500,94501", monitor_kind: "interface_group" }}
      />,
    );
    expect((group.getByLabelText("Monitoramento") as HTMLSelectElement).value).toBe("interface_group");
    expect((group.getByLabelText(/IDs das portas/i) as HTMLInputElement).value).toBe("94500,94501");
  });
});