import { describe, expect, it } from 'vitest';
import { PARTY_IDS, type PartyId } from './cache.ts';
import { sellarAnadido, type FichaMinima } from './anadido.ts';

const FECHA = '2026-11-15';
type Objeto = Record<string, unknown>;
const item = (ref: string, extra: Objeto = {}) => ({ ref, texto: `texto ${ref}`, estado: 'VERIFICADO', ...extra, fuentes: [{ url: 'https://a.es/x', medio: 'A' }] });
const ficha = (items: Objeto[], en_espera?: Objeto[]): FichaMinima => ({ secciones: [{ items }], ...(en_espera ? { en_espera } : {}) });
const todas = (f: (p: PartyId) => FichaMinima) => Object.fromEntries(PARTY_IDS.map((p) => [p, f(p)])) as Record<PartyId, FichaMinima>;
const items = (fichas: Record<PartyId, FichaMinima>, p: PartyId) => fichas[p].secciones[0]!.items;

describe('sellarAnadido', () => {
  it('dates a new item with the run date, the same for the four parties', () => {
    const antes = todas(() => ficha([item('1', { añadido: '2026-11-10' })]));
    const fichas = todas(() => ficha([item('1', { añadido: '2026-11-10' }), item('2')]));
    expect(sellarAnadido(fichas, antes, FECHA).anadidos).toEqual(PARTY_IDS.map((partido) => ({ partido, ref: '2' })));
    for (const p of PARTY_IDS) expect(items(fichas, p).map((i) => i.añadido)).toEqual(['2026-11-10', FECHA]);
  });

  it('dates an item promoted from en_espera today', () => {
    const antes = todas(() => ficha([], [{ ...item('7'), seccion: 'criticos-defensores' }]));
    // promover already moved it to the section (without seccion); the run's copy may still carry a date.
    const fichas = todas(() => ficha([item('7', { añadido: '2026-11-01' })]));
    expect(sellarAnadido(fichas, antes, FECHA).anadidos).toHaveLength(4);
    expect(items(fichas, 'vox')[0]!.añadido).toBe(FECHA);
  });

  it('keeps the snapshot date of an existing item even when the run copy differs or lacks it', () => {
    const antes = todas(() => ficha([item('1', { añadido: '2026-11-10' }), item('2', { añadido: '2026-11-11' })]));
    const fichas = todas(() => ficha([item('1', { añadido: '2026-11-14' }), item('2')]));
    expect(sellarAnadido(fichas, antes, FECHA)).toEqual({ anadidos: [], sinRef: [] });
    expect(items(fichas, 'pp').map((i) => i.añadido)).toEqual(['2026-11-10', '2026-11-11']);
  });

  it('leaves an undated snapshot item undated', () => {
    const antes = todas(() => ficha([item('1')]));
    const fichas = todas(() => ficha([item('1', { añadido: '2026-11-14' })]));
    expect(sellarAnadido(fichas, antes, FECHA)).toEqual({ anadidos: [], sinRef: [] });
    expect('añadido' in items(fichas, 'psoe')[0]!).toBe(false);
  });

  it('removes añadido from held items', () => {
    const fichas = todas(() => ficha([], [{ ...item('9', { añadido: '2026-11-14' }), seccion: 'criticos-defensores' }]));
    sellarAnadido(fichas, todas(() => ficha([])), FECHA);
    expect(fichas['frente-amplio'].en_espera).toEqual([{ ...item('9'), seccion: 'criticos-defensores' }]);
  });

  it('puts añadido right after ref', () => {
    const fichas = todas(() => ficha([{ texto: 'x', ref: '3', añadido: 'viejo', estado: 'PARCIAL', fuentes: [] }]));
    sellarAnadido(fichas, {}, FECHA);
    expect(Object.keys(items(fichas, 'pp')[0]!)).toEqual(['texto', 'ref', 'añadido', 'estado', 'fuentes']);
    const nuevo = todas(() => ficha([item('4')]));
    sellarAnadido(nuevo, {}, FECHA);
    expect(Object.keys(items(nuevo, 'vox')[0]!)).toEqual(['ref', 'añadido', 'texto', 'estado', 'fuentes']);
  });

  it('reports an item without a string ref apart and leaves it undated', () => {
    const { ref: _ref, ...sinRef } = item('x', { añadido: '2026-11-14' });
    const fichas = todas((p) => ficha(p === 'vox' ? [item('1'), sinRef, { ...item('2'), ref: 5 }] : [item('1')]));
    expect(sellarAnadido(fichas, {}, FECHA)).toEqual({
      anadidos: PARTY_IDS.map((partido) => ({ partido, ref: '1' })),
      sinRef: [
        { partido: 'vox', seccion: 0, indice: 1 },
        { partido: 'vox', seccion: 0, indice: 2 },
      ],
    });
    expect(items(fichas, 'vox').map((i) => i.añadido)).toEqual([FECHA, undefined, undefined]);
  });

  it('changes nothing when run twice', () => {
    const antes = todas(() => ficha([item('1', { añadido: '2026-11-10' }), item('2')]));
    const fichas = todas(() => ficha([item('1'), item('2', { añadido: '2026-11-12' }), item('3')], [{ ...item('8', { añadido: FECHA }), seccion: 'temas' }]));
    const primera = sellarAnadido(fichas, antes, FECHA);
    const texto = JSON.stringify(fichas);
    expect(sellarAnadido(fichas, antes, FECHA)).toEqual(primera);
    expect(JSON.stringify(fichas)).toBe(texto);
  });
});
