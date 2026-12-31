import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { connectConfirmedCandeiasJacuipe } from "@/lib/network.functions";
import { Button } from "@/components/ui/button";

export default function CandeiasJacuipeCorrection() {
  const queryClient = useQueryClient();
  const connect = useServerFn(connectConfirmedCandeiasJacuipe);
  const mutation = useMutation({
    mutationFn: () => connect(),
    onSuccess: async () => {
      await Promise.all(["network", "zabbix", "attenuation", "outages"].map((queryKey) => queryClient.invalidateQueries({ queryKey: [queryKey] })));
    },
  });
  const result = mutation.data;

  return <div className="space-y-2 border-t pt-3">
    <p className="text-xs font-semibold">Candeias × Jacuipe · LINE 2</p>
    <p className="text-xs text-muted-foreground">Religa somente esse trecho ao alarme Loss da Line 2 do TMD400G-SD#775 de Candeias. O item atual é validado no Zabbix; os OSC1 isolados não abrem rompimento e outro monitoramento existente não é substituído.</p>
    <Button type="button" variant="outline" size="sm" className="h-auto whitespace-normal" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
      {mutation.isPending ? "Validando e religando…" : "Religar Candeias × Jacuipe · Line 2"}
    </Button>
    {result && <p role="status" className="text-xs text-muted-foreground">Candeias × Jacuipe: {result.added} ligação criada · {result.applied} monitoramento aplicado · {result.unchanged} já estava correto. O mapa será atualizado.</p>}
    {mutation.error && <p role="alert" className="text-xs text-destructive">Nenhuma alteração foi aplicada. {mutation.error instanceof Error ? mutation.error.message : "Erro ao religar Candeias × Jacuipe"}</p>}
  </div>;
}
