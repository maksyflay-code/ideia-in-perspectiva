import type { Pop } from "./network.types";

type Location = Pick<Pop, "lat" | "lng">;

/** Great-circle distance of saved locations, never screen-displaced markers or cable length. */
export function coordinateDistanceKm(from: Location | undefined, to: Location | undefined): number | undefined {
  if (!from || !to) return undefined;
  if (![from, to].every((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180)) return undefined;
  const rad = Math.PI / 180;
  const a = Math.sin((to.lat - from.lat) * rad / 2) ** 2
    + Math.cos(from.lat * rad) * Math.cos(to.lat * rad) * Math.sin((to.lng - from.lng) * rad / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

export function mapDistanceDescription(from: Location | undefined, to: Location | undefined) {
  const km = coordinateDistanceKm(from, to);
  return km === undefined ? "Distância em linha reta indisponível" : `${km.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km em linha reta`;
}