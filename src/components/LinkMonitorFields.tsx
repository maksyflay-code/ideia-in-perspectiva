import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getPadtecOpticalItems } from "@/lib/network.functions";
import type { Link } from "@/lib/network.types";
import { PADTEC_MONITOR_HOST } from "@/lib/optical-status";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";

const input = "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring";
type MonitorKind = NonNullable<Link["monitor_kind"]>;
const MONITOR_KINDS = new Set<MonitorKind>(["interface", "interface_group", "olp_power", "padtec_loss", "padtec_spvl", "dci_osc_pair"]);
export function parseMonitorKind(value: unknown): MonitorKind {
  return typeof value === "string" && MONITOR_KINDS.has(value as MonitorKind) ? (value as MonitorKind) : "interface";
}

export default function LinkMonitorFields({ link }: { link: Link | null }) {
  const [kind, setKind] = useState<MonitorKind>(parseMonitorKind(link?.monitor_kind));
  const [items, setItems] = useState<Awaited<ReturnType<typeof getPadtecOpticalItems>>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loadItems = useServerFn(getPadtecOpticalItems);
  const [itemId, setItemId] = useState(link?.zabbix_item ?? "");
  const [downValue, setDownValue] = useState(link?.optical_down_value ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const selected = items.find((i) => i.itemid === itemId);
  async function load() {
    setBusy(true);
    setError("");
    try { setItems(await loadItems()); }
    catch (e) { setError(e instanceof Error ? e.message : "Não foi possível consultar o Zabbix"); }
    finally { setBusy(false); }
  }
  return <div className="space-y-3">
    <label htmlFor="link-monitor" className="block text-xs text-muted-foreground">Monitoramento</label>
    <select id="link-monitor" name="monitor_kind" className={input} value={kind} onChange={(e) => {
      const next = parseMonitorKind(e.target.value);
      setKind(next);
      setItemId(""); setDownValue(""); setConfirmed(false);
    }}>
      <option value="interface">Estado da porta / Line · switch, ECI ou DCI OLP</option>
      <option value="interface_group">Grupo de portas · ifOperStatus (IDs separados por vírgula)</option>
      <option value="olp_power">Proteção óptica (OLP) · potência de entrada</option>
      <option value="padtec_loss">Padtec · perda de sinal óptico da Line</option>
      <option value="padtec_spvl">Padtec · canal de supervisão (SPVL)</option>
      <option value="dci_osc_pair">Datacom · OSC das duas pontas</option>
    </select>
    <label className="block text-xs text-muted-foreground" htmlFor="link-host">Host Zabbix</label>
    <input key={kind} id="link-host" name="zh" className={input} readOnly={kind === "padtec_loss" || kind === "padtec_spvl"}
      defaultValue={kind === "padtec_loss" || kind === "padtec_spvl" ? PADTEC_MONITOR_HOST : link?.zabbix_host ?? ""} placeholder="Ex: sw-serrinha" />
    {kind === "interface" ? <>
      <label className="block text-xs text-muted-foreground" htmlFor="link-item">Item ID · estado da porta ou sinal da Line OLP</label>
      <input id="link-item" name="zi" inputMode="numeric" pattern="[0-9]*" className={input} value={itemId}
        onChange={(e) => setItemId(e.target.value)} placeholder="ID do item da porta deste enlace" />
      <p className="text-xs text-muted-foreground">No OLP Datacom, use o item “Estado do sinal” da Line deste cabo. Margem, potência e “Linha ativa” não são itens de estado; cadastre cada cabo separadamente.</p>
    </> : kind === "interface_group" ? <>
      <label className="block text-xs text-muted-foreground" htmlFor="link-group-item">IDs das portas · separados por vírgula (ifOperStatus)</label>
      <input id="link-group-item" name="zi" pattern="[0-9,\s]*" className={input} value={itemId}
        onChange={(e) => setItemId(e.target.value)} placeholder="Ex: 94500,94501,94502" />
    </> : kind === "olp_power" ? <>
      <label className="block text-xs text-muted-foreground" htmlFor="link-olp-item">IDs da proteção óptica (OLP) · separados por vírgula</label>
      <input id="link-olp-item" name="zi" pattern="[0-9,\s]*" className={input} value={itemId}
        onChange={(e) => setItemId(e.target.value)} placeholder="Ex: 161759,161757" />
    </> : kind === "dci_osc_pair" ? <>
      <p className="text-xs text-muted-foreground">Informe os hosts na mesma ordem dos IDs: primeiro uma ponta, depois a outra. Qualquer OSC caído abre rompimento.</p>
      <label className="block text-xs text-muted-foreground" htmlFor="link-dci-item">IDs dos itens operacionais OSC · um por ponta</label>
      <input id="link-dci-item" name="zi" pattern="[0-9,\s]*" className={input} value={itemId}
        onChange={(e) => setItemId(e.target.value)} placeholder="Ex: 194280,194281" />
    </> : kind === "padtec_spvl" ? <>
      <label className="block text-xs text-muted-foreground" htmlFor="link-spvl-item">IDs do alarme "SFP down alarm" · um por ponta, separados por vírgula</label>
      <input id="link-spvl-item" name="zi" className={input} value={itemId}
        onChange={(e) => setItemId(e.target.value)} placeholder="Ex: 141497,141473" />
      <p className="text-xs text-muted-foreground">Qualquer ponta em alarme nos últimos 5 minutos deixa a linha vermelha.</p>
    </> : <>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={load}>
        <RefreshCw className={busy ? "animate-spin motion-reduce:animate-none" : ""} />
        {busy ? "Consultando…" : "Consultar Lines no Zabbix"}
      </Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <label htmlFor="link-optical-item" className="block text-xs text-muted-foreground">Alarme Loss · equipamento / placa / Line</label>
      <select id="link-optical-item" name="zi" className={input} required value={itemId} onChange={(e) => {
        setItemId(e.target.value); setDownValue(""); setConfirmed(false);
      }}>
        <option value="">Selecione a Line…</option>
        {link?.monitor_kind === "padtec_loss" && link.zabbix_item && !items.some((i) => i.itemid === link.zabbix_item) &&
          <option value={link.zabbix_item}>Item cadastrado · {link.zabbix_item}</option>}
        {items.map((i) => <option key={i.itemid} value={i.itemid}>{i.name} · ID {i.itemid}</option>)}
      </select>
      {selected?.valuemap?.mappings?.length ? <dl className="text-xs text-muted-foreground">
        {selected.valuemap.mappings.map((m, index) => <div key={index}><dt className="inline">{m.value}: </dt><dd className="inline">{m.newvalue}</dd></div>)}
      </dl> : null}
      <label htmlFor="link-loss-value" className="block text-xs text-muted-foreground">Valor que significa perda de sinal</label>
      <select id="link-loss-value" name="optical_down_value" required value={downValue} className={input}
        onChange={(e) => { setDownValue(e.target.value); setConfirmed(false); }}>
        <option value="">Não confirmado</option><option value="1">1 = perda de sinal · 0 = sem alarme</option>
        <option value="0">0 = perda de sinal · 1 = sem alarme</option>
      </select>
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <input type="checkbox" required checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        Confirmei que esta Line corresponde ao trecho e que o valor escolhido significa perda de sinal.
      </label>
    </>}
  </div>;
}