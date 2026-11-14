/**
 * `añadido`: the date of the collection that published an item (the site sorts
 * by it and labels the latest batch). Stamped by the `ajustar` stage, the same
 * rule for the four parties, against the start-of-day snapshot (`antes/partidos`):
 *
 * - A published item whose ref the snapshot did not publish (new today, or
 *   promoted from en_espera today) gets the run date.
 * - A published item the snapshot already published keeps the snapshot's
 *   date, whatever the run's copy says; without one in the snapshot, it has none.
 * - A held item (en_espera) has none.
 *
 * `añadido` goes right after `ref`. Deterministic and idempotent: the date is an argument.
 */
import { PARTY_IDS, type PartyId } from './cache.ts';

type Objeto = Record<string, unknown>;

/** What sellarAnadido reads of a party file. */
export interface FichaMinima {
  secciones: { items: Objeto[] }[];
  en_espera?: Objeto[];
}

const esObjeto = (x: unknown): x is Objeto => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The snapshot's published refs, each with its `añadido` (undefined when it has none). */
function publicadosEn(antes: unknown): Map<string, string | undefined> {
  const publicados = new Map<string, string | undefined>();
  const secciones = esObjeto(antes) && Array.isArray(antes.secciones) ? antes.secciones : [];
  for (const seccion of secciones) {
    const items = esObjeto(seccion) && Array.isArray(seccion.items) ? seccion.items : [];
    for (const item of items) {
      if (!esObjeto(item) || typeof item.ref !== 'string') continue;
      publicados.set(item.ref, typeof item.añadido === 'string' ? item.añadido : undefined);
    }
  }
  return publicados;
}

/** The item with `añadido` right after `ref` (or without it). */
function conAnadido(item: Objeto, anadido: string | undefined): Objeto {
  const salida: Objeto = {};
  for (const [clave, valor] of Object.entries(item)) {
    if (clave === 'añadido') continue;
    salida[clave] = valor;
    if (clave === 'ref' && anadido !== undefined) salida.añadido = anadido;
  }
  return salida;
}

/** Stamps `añadido` on every party's items (see above). Mutates `fichas`; returns the items dated today. */
export function sellarAnadido(fichas: Record<PartyId, FichaMinima>, antes: Partial<Record<PartyId, unknown>>, fecha: string): { partido: PartyId; ref: string }[] {
  const sellados: { partido: PartyId; ref: string }[] = [];
  for (const partido of PARTY_IDS) {
    const ficha = fichas[partido];
    const publicados = publicadosEn(antes[partido]);
    for (const seccion of ficha.secciones) {
      seccion.items = seccion.items.map((item) => {
        const ref = String(item.ref);
        if (publicados.has(ref)) return conAnadido(item, publicados.get(ref));
        sellados.push({ partido, ref });
        return conAnadido(item, fecha);
      });
    }
    if (ficha.en_espera) ficha.en_espera = ficha.en_espera.map((item) => conAnadido(item, undefined));
  }
  return sellados;
}
