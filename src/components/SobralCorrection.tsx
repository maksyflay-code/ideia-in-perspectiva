import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { applySobralCorrections } from "@/lib/network.functions";
import { Button } from "@/components/ui/button";

export default function SobralCorrection() {
  const queryClient = useQueryClient();
  const apply = useServerFn(applySobralCorrections);
  const mutation = useMutation({
    mutationFn: () => apply(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["network"] }),
        queryClient.invalidateQueries({ queryKey: ["zabbix"] }),
        queryClient.invalidateQueries({ queryKey: ["attenuation"] }),
        queryClient.invalidateQueries({ queryKey: ["outages"] }),
      ]);
    },
  });
  const result = mutation.data;

  return <div className="space-y-2 border-t pt-3">
    <p className="text-xs font-semibold">Novo TM de Sobral e LAG de Picos</p>
    <p className="text-xs text-muted-foreground">Valida os itens no Zabbix e corrige Juazeiro × Picos, Canindé × Sobral e Sobral × Fortaleza de uma só vez. Distâncias e leituras ópticas cadastradas são preservadas.</p>
    <Button type="button" variant="outline" size="sm" className="h-auto whitespace-normal" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
      {mutation.isPending ? "Validando e aplicando…" : "Aplicar correções de Sobral e Picos"}
    </Button>
    {result && <p role="status" className="text-xs text-muted-foreground">{result.updated} ligação(ões) atualizada(s) · {result.unchanged} já estava(m) correta(s). O mapa será atualizado.</p>}
    {mutation.error && <p role="alert" className="text-xs text-destructive">Nenhuma alteração foi aplicada. {mutation.error instanceof Error ? mutation.error.message : "Erro ao aplicar correções"}</p>}
  </div>;
}
