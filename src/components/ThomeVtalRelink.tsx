import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { relinkThomeVtal } from "@/lib/network.functions";
import { Button } from "@/components/ui/button";

const LABEL = { ready: "Pronto para religar", current: "Já ligado", blocked: "Não religado" } as const;

export default function ThomeVtalRelink() {
  const queryClient = useQueryClient();
  const run = useServerFn(relinkThomeVtal);
  const mutation = useMutation({
    mutationFn: (apply: boolean) => run({ data: { apply } }),
    onSuccess: async (_, apply) => {
      if (!apply) return;
      await Promise.all(["network", "zabbix", "attenuation", "outages"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });
  const result = mutation.data;
  const row = result?.row;
  return <div className="space-y-2 border-t pt-3">
    <p className="text-xs font-semibold">Thomé × Vtal · reparo Voanet</p>
    <p className="text-xs text-muted-foreground">Procura os OSC 1/1/2 confirmados nas duas pontas e mostra o que seria ligado. Nada muda até você confirmar.</p>
    <Button type="button" variant="outline" size="sm" className="h-auto whitespace-normal" disabled={mutation.isPending} onClick={() => mutation.mutate(false)}>
      {mutation.isPending ? "Consultando o Zabbix…" : "Conferir Thomé × Vtal"}
    </Button>
    {row && <div className="space-y-2 rounded-md border p-2 text-xs">
      <p className={row.state === "blocked" ? "text-destructive" : "text-muted-foreground"}>{LABEL[row.state]} · {row.reason}</p>
      {row.items.map((item) => <p key={item.itemid} className="break-all text-muted-foreground">{item.host} · {item.name} · item {item.itemid} · valor {item.value || "—"}</p>)}
      {row.seen.length > 0 && <p className="break-all text-muted-foreground">Itens OSC vistos: {row.seen.join("; ")}</p>}
      {result && result.updated > 0 && <p role="status" className="text-muted-foreground">Trecho religado. O mapa será atualizado.</p>}
      {row.state === "ready" && <Button type="button" size="sm" className="h-auto whitespace-normal" disabled={mutation.isPending} onClick={() => mutation.mutate(true)}>Religar Thomé × Vtal</Button>}
    </div>}
    {mutation.error && <p role="alert" className="text-xs text-destructive">Nenhuma alteração foi aplicada. {mutation.error instanceof Error ? mutation.error.message : "Erro ao consultar o Zabbix"}</p>}
  </div>;
}
