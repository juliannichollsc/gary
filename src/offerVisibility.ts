// GARY 🐾 — ofertas VENCIDAS (decisión del dueño 2026-12-23): una oferta pendiente con más de 7 días pasa a
// `[x] … — fuera de la ventana de 7 días` al iniciar y al cerrar cada búsqueda (engines/merge-offers.mjs expireRows).
// La app las OCULTA en todas partes: no son aplicadas ni pendientes. Siguen en data/offers-master.md como historial.
import type { Offer } from "./views/OffersView";

export const isExpired = (o: Offer): boolean => /fuera de la ventana/i.test(o.meta ?? "");
export const visibleOffers = (list: Offer[] | null | undefined): Offer[] => (list ?? []).filter((o) => !isExpired(o));
