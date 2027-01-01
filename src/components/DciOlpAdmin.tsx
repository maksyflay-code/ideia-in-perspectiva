import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { manageDciOlp, savePop } from "@/lib/network.functions";
import type { DciOlpReview, DciOlpRow } from "@/lib/dci-olp";
import type { Network } from "@/lib/network.types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

type Action = Parameters<ReturnType<typeof useServerFn<typeof manageDciOlp>>>[0]["data"];
const input = "w-full rounded-md border bg-background px-2 py-2 text-xs";

function CreateDciPop({ host, network, onSaved }: { host: string; network: Network; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient(), run = useServerFn(savePop);
  const mutation = useMutation({
    mutationFn: (data: Parameters<typeof run>[0]["data"]) => run({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["network"] });
      setOpen(false);
      onSaved();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (mutation.isPending || network.pops.some((p) => p.name === host)) return;
    const fields = new FormData(event.currentTarget);
    mutation.mutate({
      name: host, city: String(fields.get("city") ?? "").trim(),
      lat: Number(String(fields.get("lat") ?? "").replace(",", ".")),
      lng: Number(String(fields.get("lng") ?? "").replace(",", ".")),
      notes: String(fields.get("notes") ?? ""),
    });
  }
  return <Dialog open={open} onOpenChange={(value) => { if (!mutation.isPending) { setOpen(value); mutation.reset(); } }}>
    <Button type="button" variant="outline" size="sm" className="h-auto whitespace-normal" onClick={() => setOpen(true)}>Cadastrar POP {host}</Button>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto">
      <DialogTitle>Cadastrar POP {host}</DialogTitle>
      <DialogDescription>Informe a localização real do equipamento. Depois escolha o destino e o cabo de cada Line na revisão OLP.</DialogDescription>
      <form className="space-y-3" onSubmit={submit}>
        <label className="block text-xs">Nome técnico<input className={input} value={host} readOnly /></label>
        <label className="block text-xs">Cidade<input name="city" className={input} required maxLength={80} /></label>
        <label className="block text-xs">Latitude<input name="lat" className={input} required inputMode="decimal" placeholder="Coordenada real do POP" /></label>
        <label className="block text-xs">Longitude<input name="lng" className={input} required inputMode="decimal" placeholder="Coordenada real do POP" /></label>
        <label className="block text-xs">Observações<textarea name="notes" className={input} maxLength={500} /></label>
        {mutation.error && <p role="alert" className="text-xs text-destructive">Não foi possível cadastrar. Confira a cidade e as coordenadas e tente novamente.</p>}
        <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? "Cadastrando POP…" : "Salvar POP e continuar"}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}

function OlpChoice({ row, network, busy, save, onPopSaved }: { row: DciOlpRow; network: Network; busy: boolean; save: (action: Action) => void; onPopSaved: () => void }) {
  const [toPop, setToPop] = useState("");
  const [cable, setCable] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const from = network.pops.find((p) => p.name === row.host);
  const choices = network.links.filter((l) => from && ((l.from_pop === from.id && l.to_pop === Number(toPop)) || (l.to_pop === from.id && l.from_pop === Number(toPop))));
  const canSave = row.sourceExists && row.status.state !== "unknown" && row.registered.length === 0;
  return <article className="space-y-2 rounded-md border p-3 text-xs">
    <p className="break-words font-semibold">{row.host} · OLP {row.slot} · Line {row.line}</p>
    <p className="break-words text-muted-foreground">{row.name} · item {row.itemId}</p>
    <p>{row.status.message} · Rx {row.rx === null ? "indisponível" : `${row.rx.toFixed(2).replace(".", ",")} dBm`}</p>
    {row.registered.length > 0 && <p>Já cadastrado na ligação {row.registered.join(", ")}.</p>}
    {!row.sourceExists && <div className="space-y-2">
      <p className="text-destructive">Cadastre primeiro um único POP {row.host}, com sua localização real.</p>
      {!network.pops.some((p) => p.name === row.host) && <CreateDciPop host={row.host} network={network} onSaved={onPopSaved} />}
      {network.pops.filter((p) => p.name === row.host).length > 1 && <p className="text-destructive">Existem POPs com este nome repetido. Corrija o cadastro na aba POPs antes de continuar.</p>}
    </div>}
    {canSave && <>
      <label className="block">Destino físico confirmado
        <select aria-label={`Destino da Line ${row.line} de ${row.host} OLP ${row.slot}`} className={input} value={toPop} onChange={(e) => { setToPop(e.target.value); setCable(""); setConfirmed(false); }}>
          <option value="">Selecione o DCI de destino…</option>
          {network.pops.filter((p) => p.name.startsWith("dci-datacom-") && p.id !== from?.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {toPop && <label className="block">Cabo a cadastrar ou corrigir
        <select aria-label={`Cabo da Line ${row.line} de ${row.host} OLP ${row.slot}`} className={input} value={cable} onChange={(e) => { setCable(e.target.value); setConfirmed(false); }}>
          <option value="">Escolha o cabo…</option>
          <option value="new">Criar novo cabo desta Line</option>
          {choices.map((l) => <option key={l.id} value={l.id}>Ligação {l.id} · {l.notes || "sem observação"} · itens {l.zabbix_item || "nenhum"}</option>)}
        </select>
      </label>}
      {cable && <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />Confirmei o destino físico e o cabo desta Line. Se escolhi uma ligação existente, autorizo substituir somente seu monitoramento.</label>}
      <Button type="button" size="sm" className="h-auto whitespace-normal" disabled={busy || !toPop || !cable || !confirmed} onClick={() => save({ action: "save", host: row.host, itemId: row.itemId, toPop: Number(toPop), confirmed: true, ...(cable === "new" ? {} : { linkId: Number(cable) }) })}>Salvar esta Line</Button>
    </>}
  </article>;
}

export default function DciOlpAdmin({ network }: { network: Network }) {
  const client = useQueryClient(), run = useServerFn(manageDciOlp);
  const [review, setReview] = useState<DciOlpReview | null>(null);
  const mutation = useMutation({
    mutationFn: (action: Action) => run({ data: action }),
    onSuccess: async (result, action) => {
      if (result.review) setReview(result.review);
      if (action.action !== "review") {
        setReview(null);
        await Promise.all(["network", "zabbix", "attenuation", "outages"].map((key) => client.invalidateQueries({ queryKey: [key] })));
      }
    },
  });
  return <section aria-label="Cadastro DCI OLP" className="space-y-3 border-t pt-3">
    <p className="text-sm font-semibold">DCI Datacom · OLP</p>
    <p className="text-xs text-muted-foreground">Jacobina × Irecê: cadastrar somente a Line 1 confirmada (OLP 1/5/1 · IRECE-CH31). Confere o item atual, sem criar POPs ou atribuir responsável.</p>
    <Button type="button" size="sm" className="h-auto whitespace-normal" disabled={mutation.isPending} onClick={() => mutation.mutate({ action: "jacobina" })}>Cadastrar Jacobina × Irecê · Line 1</Button>
    <p className="text-xs text-muted-foreground">Demais OLP: consulte as Lines 1 e 2 separadamente. O nome do item não confirma o destino físico. Escolha o destino e o cabo antes de salvar; não use alarmes de margem ou OTN.</p>
    <Button type="button" variant="outline" size="sm" className="h-auto whitespace-normal" disabled={mutation.isPending} onClick={() => mutation.mutate({ action: "review" })}>Conferir demais DCI OLP</Button>
    {mutation.isPending && <p role="status" className="text-xs">Conferindo no Zabbix…</p>}
    {mutation.data?.saved && <p role="status" className="text-xs">Ligação {mutation.data.saved.linkId} · {mutation.data.saved.message}</p>}
    {mutation.error && <p role="alert" className="text-xs text-destructive">Nenhuma alteração aplicada. {mutation.error instanceof Error ? mutation.error.message : "Não foi possível conferir o Zabbix."}</p>}
    {review && <div className="space-y-3">
      <p className="text-xs font-semibold">Lines OLP encontradas ({review.rows.length})</p>
      {review.missing.length > 0 && <div className="space-y-2 rounded-md border p-2 text-xs"><p className="font-semibold">Itens antigos ausentes ou não acessíveis à conta</p>{review.missing.map((l) => <p key={l.linkId} className="break-words">Ligação {l.linkId} · {l.from} ↔ {l.to} · {l.notes} · IDs {l.missingIds.join(", ")}. Escolha esta ligação na Line correta após confirmar o cabo.</p>)}</div>}
      {review.rows.map((row) => <OlpChoice key={`${row.host}:${row.itemId}`} row={row} network={network} busy={mutation.isPending} save={(action) => mutation.mutate(action)} onPopSaved={() => mutation.mutate({ action: "review" })} />)}
      {!review.rows.length && <p className="text-xs">Nenhum estado OLP do modelo novo acessível. Não serão inventados itens ou ligações.</p>}
    </div>}
  </section>;
}