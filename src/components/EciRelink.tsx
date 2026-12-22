import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { relinkEci } from "@/lib/network.functions";
import { Button } from "@/components/ui/button";

const LABEL = { ready: "Pronto para religar", current: "Já ligado", blocked: "Não religado" } as const;

export default function EciRelink() {
  const queryClient = useQueryClient();
  const run = useServerFn(relinkEci);
  const mutation = useMutation({
    mutationFn: (apply: boolean) => run({ data: { apply } }),
    onSuccess: async (_, apply) => {
      if (!apply) return;
      await Promise.all(["network", "zabbix", "attenuation", "outages"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });
  const result = mutation.data;
  const ready = result?.rows.filter((r) => r.state === "ready").length ?? 0;

  return <div className="space-y-2 border-t pt-3">
    <p className="text-xs font-semibold">Trechos ECI cinza</p>
    <p className="text-xs text-muted-foreground">Procura no Zabbix o item atual de cada porta OSC dos ECI e mostra o que seria ligado. Nada muda até você confirmar; distâncias e observações são preservadas.</p>
    <Button type="button" variant="outline" size="sm" className="h-auto whitespace-normal" disabled={mutation.isPending} onClick={() => mutation.mutate(false)}>
      {mutation.isPending ? "Consultando o Zabbix…" : "Conferir trechos ECI"}
    </Button>
    {result && <div className="space-y-2">
      {result.updated > 0 && <p role="status" className="text-xs text-muted-foreground">{result.updated} trecho(s) religado(s). O mapa será atualizado.</p>}
      <ul className="space-y-2">
        {result.rows.map((r) => <li key={r.label} className="rounded-md border p-2 text-xs">
          <p className="font-mono">{r.label} <span className="text-muted-foreground">· {r.port}</span></p>
          <p className={r.state === "blocked" ? "text-destructive" : "text-muted-foreground"}>{LABEL[r.state]} · {r.reason}</p>
          {r.item && <p className="break-all text-muted-foreground">{r.item.name} · {r.item.key} · item {r.item.itemid} · valor {r.item.value || "—"}</p>}
          {r.seen.length > 0 && <p className="break-all text-muted-foreground">Itens OSC vistos: {r.seen.join("; ")}</p>}
        </li>)}
      </ul>
      {ready > 0 && <Button type="button" size="sm" className="h-auto whitespace-normal" disabled={mutation.isPending} onClick={() => mutation.mutate(true)}>
        Religar {ready} trecho(s)
      </Button>}
    </div>}
    {mutation.error && <p role="alert" className="text-xs text-destructive">Nenhuma alteração foi aplicada. {mutation.error instanceof Error ? mutation.error.message : "Erro ao consultar o Zabbix"}</p>}
  </div>;
}
