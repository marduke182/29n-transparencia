import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SECCIONES, clavesDe, fusionar, huella, leerEtiquetas, maxRef, motivoRechazo, normalizar, ordenarItem } from './fusionar.ts';

let raiz: string;
let sitio: string;
let carpeta: string;

/** A fixture party file: one item per section where needed, refs like the real ones. */
const ficha = (id: string) => ({
  id,
  nombre: `Partido ${id}`,
  corte: '2026-11-09',
  tarjeta: { candidato: 'X', lema: 'Y', fuente_lema: 'https://a.es/b', que_propone: 'Z', fuente_propuesta: 'https://a.es/c' },
  secciones: SECCIONES.map((seccion) => ({
    id: seccion,
    titulo: seccion,
    items:
      seccion === 'temas'
        ? [{ ref: '23, 13', texto: 'Propone bajar el IVA de la luz.', estado: 'VERIFICADO', fuentes: [{ url: 'https://www.medio.es/a?utm_source=x', medio: 'Medio' }] }]
        : seccion === 'encuestas'
          ? [{ ref: '50a', texto: 'Encuesta previa.', estado: 'VERIFICADO', fuentes: [{ url: 'https://cis.es/e', medio: 'CIS' }] }]
          : [],
  })),
  pendientes: [],
  descartados: [{ ref: '41', estado: 'FALSO', motivo: 'm' }],
});

const propuesta = (partido: string, seccion: string, texto: string, url: string, extra: Record<string, unknown> = {}) => ({
  partido,
  seccion,
  item: { fuentes: [{ medio: 'Medio', url }], estado: 'VERIFICADO', texto },
  ...extra,
});

beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'n29-fus-'));
  sitio = join(raiz, 'sitio');
  carpeta = join(raiz, 'adjudicado');
  await mkdir(join(sitio, 'apps', '29n', 'src', 'data', 'partidos'), { recursive: true });
  await mkdir(carpeta);
  for (const id of ['pp', 'vox']) {
    await writeFile(join(sitio, 'apps', '29n', 'src', 'data', 'partidos', `${id}.json`), `${JSON.stringify(ficha(id), null, 2)}\n`);
  }
});
afterEach(async () => {
  await rm(raiz, { recursive: true, force: true });
});

const leer = (id: string, carpetaDatos = 'partidos') => readFile(join(sitio, 'apps', '29n', 'src', 'data', carpetaDatos, `${id}.json`), 'utf8');

describe('helpers', () => {
  it('normalises claims and keys on canonical URL + fingerprint', () => {
    expect(normalizar('  Propone BAJAR el IVA, de la luz!  ')).toBe('propone bajar el iva de la luz');
    expect(normalizar('Educación')).toBe('educacion');
    const a = clavesDe({ texto: 'Propone bajar el IVA de la luz.', fuentes: [{ url: 'http://www.medio.es/a/?fbclid=1' }] });
    expect(a).toEqual([`https://medio.es/a ${huella('propone bajar el iva de la luz')}`]);
  });
  it('finds the largest integer in any ref', () => {
    expect(maxRef(['23, 13', '50a', 'V1', '49 (CIS)', 'N1-critico'])).toBe(50);
    expect(maxRef([])).toBe(0);
  });
  it('orders item keys in a fixed order', () => {
    expect(Object.keys(ordenarItem({ fuentes: [], zeta: 1, estado: 'VERIFICADO', texto: 't', matiz: 'm', ref: 'x' }, '7'))).toEqual(['ref', 'texto', 'estado', 'matiz', 'fuentes', 'zeta']);
  });
});

describe('fusionar', () => {
  it('appends new items with the next integer ref per party, skipping present pairs', async () => {
    await writeFile(
      join(carpeta, 'b.json'),
      JSON.stringify([
        // Already present: same canonical URL (tracking and www stripped) and same normalised claim.
        propuesta('pp', 'temas', 'propone bajar el IVA de la luz', 'https://medio.es/a'),
        propuesta('pp', 'temas', 'Presenta su programa en Badalona.', 'https://medio.es/badalona'),
        propuesta('vox', 'candidatura', 'Cierra la lista por Madrid.', 'https://diario.es/lista'),
      ]),
    );
    await writeFile(join(carpeta, 'a.json'), JSON.stringify({ propuestas: [propuesta('pp', 'candidatura', 'Anuncia su número dos.', 'https://diario.es/dos')] }));

    const plan = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(plan.rechazados).toEqual([]);
    expect(plan.cambios.map((c) => [c.partido, c.añadidos.map((a) => [a.ref, a.seccion]), c.duplicados])).toEqual([
      ['pp', [['51', 'candidatura'], ['52', 'temas']], 1],
      ['vox', [['51', 'candidatura']], 0],
    ]);
    const pp = JSON.parse(await leer('pp'));
    expect(pp.corte).toBe('2026-11-10');
    expect(pp.secciones.find((s: { id: string }) => s.id === 'temas').items.map((i: { ref: string }) => i.ref)).toEqual(['23, 13', '52']);
    expect(Object.keys(pp.secciones[0].items[0])).toEqual(['ref', 'texto', 'estado', 'fuentes']);
  });

  it('with citable, refuses a proposal that names a URL on an unregistered host, and checks quotes only against citable documents', async () => {
    await writeFile(
      join(carpeta, 'a.json'),
      JSON.stringify([
        propuesta('pp', 'temas', 'Registrada.', 'https://medio.es/r'),
        propuesta('pp', 'temas', 'Inyectada.', 'https://ajeno.com/x'),
        propuesta('pp', 'temas', 'Dice «hola mundo».', 'https://medio.es/r2', { item: { fuentes: [{ medio: 'Medio', url: 'https://medio.es/r2' }], estado: 'VERIFICADO', texto: 'Dice «hola mundo».', cita: { texto: 'hola mundo', url: 'https://ajeno.com/y' } } }),
      ]),
    );
    const citable = (url: string) => new URL(url).hostname === 'medio.es';
    const leidas: string[] = [];
    const plan = await fusionar({ sitio, carpeta, fecha: '2026-11-10', escribir: false, citable, leer: (url) => (leidas.push(url), 'hola mundo') });
    expect(plan.rechazados.map((r) => [r.indice, r.motivo])).toEqual([
      [1, 'https://ajeno.com/x: host sin registrar en fuentes.json; no se publica sin revisión'],
      [2, 'https://ajeno.com/y: host sin registrar en fuentes.json; no se publica sin revisión'],
    ]);
    expect(leidas.every(citable)).toBe(true);
  });

  it('is idempotent: a second run on the same inputs gives an empty diff', async () => {
    await writeFile(join(carpeta, 'a.json'), JSON.stringify([propuesta('pp', 'temas', 'Nueva afirmación.', 'https://medio.es/n'), propuesta('vox', 'historial', 'Otra.', 'https://medio.es/o')]));
    await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    const despues = [await leer('pp'), await leer('vox')];
    const segundo = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(segundo.cambios.every((c) => c.añadidos.length === 0)).toBe(true);
    expect([await leer('pp'), await leer('vox')]).toEqual(despues);
  });

  it('dedups within one batch too', async () => {
    await writeFile(join(carpeta, 'a.json'), JSON.stringify([propuesta('pp', 'temas', 'Igual.', 'https://medio.es/i'), propuesta('pp', 'temas', '¡igual!', 'https://www.medio.es/i?utm_campaign=z')]));
    const plan = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(plan.cambios[0]).toMatchObject({ añadidos: [{ ref: '51' }], duplicados: 1 });
  });

  it('refuses new encuestas items from 2026-11-24 (poll ban), not before', async () => {
    await writeFile(join(carpeta, 'a.json'), JSON.stringify([propuesta('pp', 'encuestas', 'Sondeo nuevo.', 'https://medio.es/sondeo')]));
    const antes = await fusionar({ sitio, carpeta, fecha: '2026-11-23', escribir: false });
    expect(antes.rechazados).toEqual([]);
    expect(antes.cambios[0]!.añadidos).toHaveLength(1);

    const original = await leer('pp');
    const veda = await fusionar({ sitio, carpeta, fecha: '2026-11-24' });
    expect(veda.rechazados).toEqual([{ archivo: 'a.json', indice: 0, motivo: 'veda de encuestas: desde el 2026-11-24 no se añaden encuestas' }]);
    expect(veda.cambios).toEqual([]);
    expect(await leer('pp')).toBe(original);
  });

  it('rejects unpublishable proposals with a reason', async () => {
    await writeFile(
      join(carpeta, 'a.json'),
      JSON.stringify([
        propuesta('pp', 'temas', 'Sin matiz.', 'https://medio.es/p', { item: { texto: 'x', estado: 'PARCIAL', fuentes: [{ url: 'https://medio.es/p', medio: 'M' }] } }),
        propuesta('nadie', 'temas', 't', 'https://medio.es/q'),
        propuesta('pp', 'temas', 't', 'http://medio.es/inseguro'),
      ]),
    );
    const plan = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(plan.rechazados.map((r) => r.motivo)).toEqual(['PARCIAL sin matiz', 'partido desconocido "nadie"', 'fuentes: hace falta al menos una, cada una con url https y medio']);
  });

  it('checks pregunta against seccion and never writes it; keeps a context note without veredicto', async () => {
    await writeFile(
      join(carpeta, 'a.json'),
      JSON.stringify([
        propuesta('pp', 'temas', 'Con pregunta.', 'https://medio.es/q2', { pregunta: 'Q2' }),
        propuesta('pp', 'historial', 'Pregunta cruzada.', 'https://medio.es/q2h', { pregunta: 'Q2' }),
        propuesta('pp', 'verificacion', 'Bulo como afirmación.', 'https://medio.es/bulo', { pregunta: 'Q3', item: { texto: 'b', estado: 'VERIFICADO', bulo: true, fuentes: [{ url: 'https://medio.es/bulo', medio: 'M' }] } }),
        propuesta('pp', 'temas', 'En el item.', 'https://medio.es/item', { item: { texto: 'i', estado: 'VERIFICADO', pregunta: 'Q2', fuentes: [{ url: 'https://medio.es/item', medio: 'M' }] } }),
        propuesta('pp', 'temas', 'Contexto.', 'https://ine.es/c', { pregunta: 'Q2', item: { texto: 'Contexto.', estado: 'VERIFICADO', contexto: true, fuentes: [{ url: 'https://ine.es/c', medio: 'INE' }] } }),
        propuesta('pp', 'historial', 'Contexto con veredicto.', 'https://ine.es/v', { item: { texto: 'v', estado: 'VERIFICADO', contexto: true, veredicto: 'Sin datos', fuentes: [{ url: 'https://ine.es/v', medio: 'INE' }] } }),
      ]),
    );
    const plan = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(plan.rechazados.map((r) => [r.indice, r.motivo])).toEqual([
      [1, expect.stringMatching(/no corresponde a la sección historial/)],
      [2, expect.stringMatching(/responde a Q6/)],
      [3, 'pregunta va en la propuesta, junto a seccion, no en el item'],
      [5, 'una nota de contexto no lleva veredicto'],
    ]);
    const pp = JSON.parse(await leer('pp'));
    const temas = pp.secciones.find((s: { id: string }) => s.id === 'temas').items;
    expect(temas.slice(-2)).toEqual([
      { ref: '51', texto: 'Contexto.', estado: 'VERIFICADO', contexto: true, fuentes: [{ url: 'https://ine.es/c', medio: 'INE' }] },
      { ref: '52', texto: 'Con pregunta.', estado: 'VERIFICADO', fuentes: [{ medio: 'Medio', url: 'https://medio.es/q2' }] },
    ]);
  });

  it('writes held items to the top-level en_espera with their seccion, and dedups against them', async () => {
    const enEspera = propuesta('pp', 'cambios', 'Pendiente de contraste.', 'https://medio.es/espera', { en_espera: true });
    Object.assign(enEspera.item, { antes: 'Antes.', ahora: 'Ahora.' });
    await writeFile(join(carpeta, 'a.json'), JSON.stringify([enEspera]));
    await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    const pp = JSON.parse(await leer('pp'));
    expect(pp.en_espera).toEqual([{ ref: '51', texto: 'Pendiente de contraste.', estado: 'VERIFICADO', antes: 'Antes.', ahora: 'Ahora.', fuentes: [{ medio: 'Medio', url: 'https://medio.es/espera' }], seccion: 'cambios' }]);
    expect(pp.secciones.find((s: { id: string }) => s.id === 'cambios').items).toEqual([]);
    const segundo = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(segundo.cambios[0]).toMatchObject({ añadidos: [], duplicados: 1 });
  });

});

describe('motivoRechazo: the site publication rules it shares', () => {
  const FECHA = '2026-11-11';
  const quince = 'han decidido despertar de la siesta después de ocho años sin salir a la calle';
  const catorce = 'han decidido despertar de la siesta después de ocho años sin salir afuera';
  const bulo = (estado: string) =>
    propuesta('vox', 'verificacion', 'Según Maldita.es, no hay tal acuerdo.', 'https://maldita.es/desinfo/x', {
      pregunta: 'Q6',
      item: { texto: 'Según Maldita.es, no hay tal acuerdo.', estado, matiz: 'Según el relato de Maldita.es.', bulo: true, veredicto: 'Engañoso', fuentes: [{ medio: 'Maldita.es', url: 'https://maldita.es/desinfo/x' }] },
    });

  it('refuses a bulo that is not VERIFICADO (the site requires it for every party)', () => {
    expect(motivoRechazo(bulo('PARCIAL') as never, FECHA)).toMatch(/bulo.*VERIFICADO/);
    expect(motivoRechazo(bulo('VERIFICADO') as never, FECHA)).toBeUndefined();
  });

  it('refuses quotes of 15 words or more, in texto «…» or in cita, like the site', () => {
    expect(motivoRechazo(propuesta('pp', 'temas', `Tellado dijo que los sindicatos «${catorce}».`, 'https://medio.es/t') as never, FECHA)).toBeUndefined();
    expect(motivoRechazo(propuesta('pp', 'temas', `Tellado dijo que los sindicatos «${quince}».`, 'https://medio.es/t') as never, FECHA)).toMatch(/15 palabras/);
    const conCita = propuesta('pp', 'temas', 'Tellado habló de los sindicatos.', 'https://medio.es/t');
    (conCita.item as Record<string, unknown>).cita = { texto: quince, url: 'https://medio.es/t' };
    expect(motivoRechazo(conCita as never, FECHA)).toMatch(/15 palabras/);
  });

  it('refuses a quote that is not literally in the cached text of the URL it cites (citas.ts), only with a cache reader', () => {
    const leer = (url: string) => (url === 'https://medio.es/t' ? 'Tellado dijo que los sindicatos han despertado de la siesta.' : undefined);
    const con = (texto: string, url = 'https://medio.es/t') => propuesta('pp', 'temas', texto, url) as never;
    expect(motivoRechazo(con('Tellado dijo que «los sindicatos han despertado».'), FECHA, leer)).toBeUndefined();
    expect(motivoRechazo(con('Tellado dijo que «los sindicatos se han despertado».'), FECHA, leer)).toBe('texto: cita «los sindicatos se han despertado» no aparece en https://medio.es/t');
    expect(motivoRechazo(con('Tellado dijo que «los sindicatos».', 'https://medio.es/otra'), FECHA, leer)).toMatch(/^texto: cita «los sindicatos» sin texto en caché/);
    expect(motivoRechazo(con('Tellado dijo que «los sindicatos se han despertado».'), FECHA)).toBeUndefined();
  });
});

describe('fusionar: perfiles', () => {
  const perfil = (partido: string, extra: Record<string, unknown> = {}) => ({
    partido,
    periodo: { desde: '2026-10-05', hasta: '2026-11-09' },
    limites: [],
    documentos: [
      { id: `${partido}-d1`, titulo: 'Nota', fecha: '2026-10-20', fecha_fuente: 'Fecha impresa', tipo: 'nota de prensa', url: 'https://web.es/notas/una', procedencia: { via: 'web', consultado: '2026-11-09' } },
    ],
    propuestas: [{ id: `${partido}-p3`, tema: 'VIV', texto: 'Propone más vivienda pública.', cita: { texto: 'más vivienda', documento: `${partido}-d1` }, documentos: [`${partido}-d1`] }],
    mensajes: [],
    ...extra,
  });
  const rutaPerfil = (id: string) => join(sitio, 'apps', '29n', 'src', 'data', 'perfiles', `${id}.json`);
  const documento = (url: string, titulo = 'Programa') => ({
    partido: 'vox',
    destino: 'perfil',
    tipo: 'documento',
    documento: { procedencia: { consultado: '2026-11-10', via: 'rss' }, url, titulo, fecha: '2026-11-08', fecha_fuente: 'pubDate del feed', tipo: 'programa electoral' },
  });

  beforeEach(async () => {
    await mkdir(join(sitio, 'apps', '29n', 'src', 'data', 'perfiles'), { recursive: true });
    for (const id of ['frente-amplio', 'pp', 'psoe', 'vox']) await writeFile(rutaPerfil(id), `${JSON.stringify(perfil(id), null, 2)}\n`);
  });

  it('adds documents, propuestas and mensajes in the perfil shape, continuing the ids', async () => {
    await writeFile(
      join(carpeta, 'a.json'),
      JSON.stringify([
        { partido: 'vox', destino: 'perfil', tipo: 'mensaje', mensaje: { texto: 'Critica al Gobierno por la vivienda.', tipo: 'critica_al_gobierno', documentos: ['https://www.web.es/programa?utm_source=x'] } },
        { partido: 'vox', destino: 'perfil', tipo: 'propuesta', propuesta: { tema: 'EDU', texto: 'Propone gratuidad de 0 a 3.', cita: { texto: 'gratuidad de 0 a 3', documento: 'https://web.es/programa', pagina: 4 }, documentos: ['https://web.es/programa', 'https://web.es/notas/una'] } },
        documento('https://web.es/programa'),
      ]),
    );
    const plan = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(plan.rechazados).toEqual([]);
    expect(plan.cambios).toEqual([
      {
        ruta: rutaPerfil('vox'),
        partido: 'vox',
        destino: 'perfil',
        duplicados: 0,
        añadidos: [
          { ref: 'vox-d2', seccion: 'documento', url: 'https://web.es/programa' },
          { ref: 'vox-p4', seccion: 'propuesta', url: 'https://web.es/programa' },
          { ref: 'vox-m1', seccion: 'mensaje', url: 'https://web.es/programa' },
        ],
      },
    ]);
    const vox = JSON.parse(await readFile(rutaPerfil('vox'), 'utf8'));
    expect(vox.documentos[1]).toEqual({ id: 'vox-d2', titulo: 'Programa', fecha: '2026-11-08', fecha_fuente: 'pubDate del feed', tipo: 'programa electoral', url: 'https://web.es/programa', procedencia: { via: 'rss', consultado: '2026-11-10' } });
    expect(Object.keys(vox.documentos[1])).toEqual(['id', 'titulo', 'fecha', 'fecha_fuente', 'tipo', 'url', 'procedencia']);
    expect(vox.propuestas[1]).toEqual({ id: 'vox-p4', tema: 'EDU', texto: 'Propone gratuidad de 0 a 3.', cita: { texto: 'gratuidad de 0 a 3', documento: 'vox-d2', pagina: 4 }, documentos: ['vox-d2', 'vox-d1'] });
    expect(vox.mensajes).toEqual([{ id: 'vox-m1', tipo: 'critica_al_gobierno', texto: 'Critica al Gobierno por la vivienda.', documentos: ['vox-d2'] }]);
    // The validator wants one periodo for all four: hasta moves everywhere.
    for (const id of ['frente-amplio', 'pp', 'psoe', 'vox']) expect(JSON.parse(await readFile(rutaPerfil(id), 'utf8')).periodo).toEqual({ desde: '2026-10-05', hasta: '2026-11-10' });
  });

  it('is idempotent and dedups on document URL + text fingerprint', async () => {
    await writeFile(
      join(carpeta, 'a.json'),
      JSON.stringify([
        documento('https://web.es/programa'),
        documento('https://web.es/notas/una/', 'Otro título, mismo documento'),
        { partido: 'vox', destino: 'perfil', tipo: 'propuesta', propuesta: { tema: 'VIV', texto: '¡Propone más vivienda pública!', cita: { texto: 'más vivienda', documento: 'https://web.es/notas/una' }, documentos: ['https://web.es/notas/una'] } },
      ]),
    );
    const primero = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(primero.cambios[0]).toMatchObject({ añadidos: [{ ref: 'vox-d2' }], duplicados: 2 });
    const antes = await Promise.all(['pp', 'vox'].map((id) => readFile(rutaPerfil(id), 'utf8')));
    const segundo = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(segundo.cambios[0]).toMatchObject({ añadidos: [], duplicados: 3 });
    expect(await Promise.all(['pp', 'vox'].map((id) => readFile(rutaPerfil(id), 'utf8')))).toEqual(antes);
  });

  it('leaves periodo alone when nothing is added, and rejects unknown documents and bad shapes', async () => {
    await writeFile(
      join(carpeta, 'a.json'),
      JSON.stringify([
        { partido: 'pp', destino: 'perfil', tipo: 'mensaje', mensaje: { tipo: 'valores', texto: 'x', documentos: ['https://web.es/no-existe'] } },
        { partido: 'pp', destino: 'perfil', tipo: 'propuesta', propuesta: { tema: 'POL', texto: 'x', cita: { texto: 'x', documento: 'https://web.es/notas/una' }, documentos: ['https://web.es/notas/una'] } },
        { ...documento('https://web.es/z'), documento: { ...documento('https://web.es/z').documento, procedencia: { via: 'proxy', consultado: '2026-11-10' } } },
      ]),
    );
    const original = await readFile(rutaPerfil('pp'), 'utf8');
    const plan = await fusionar({ sitio, carpeta, fecha: '2026-11-10' });
    expect(plan.rechazados.map((r) => r.motivo)).toEqual([
      'mensaje: el documento https://web.es/no-existe no está en el perfil ni en esta ejecución',
      'propuesta: tema "POL" no admitido',
      'documento: procedencia.via "proxy" no admitida',
    ]);
    expect(await readFile(rutaPerfil('pp'), 'utf8')).toBe(original);
  });
});

/** The site's VEREDICTO_POR_ETIQUETA as equidad.ts writes it on 14 Nov 2026 (literal copy, parsed as text). */
const EQUIDAD = `import type { Veredicto } from './veredictos';

export const VEREDICTO_POR_ETIQUETA: Record<string, Record<string, Veredicto>> = {
  // Labels seen on the published findings; add a label here before using it in a matiz.
  'Maldita.es': { Falso: 'Engañoso', Alerta: 'Engañoso', Verdadero: 'Respaldado', Contexto: 'Matizable' },
  Newtral: { Falso: 'Engañoso' },
  Verificat: { "T'ho expliquem": 'Matizable', 'No comprovable': 'Sin datos' },
};

const ETIQUETA = /^(.+?) lo califica de «([^»]+)»\\./;
`;

describe('the shape and labels the site build checks, caught at the merge for every party', () => {
  const FECHA = '2026-11-14';
  const etiquetas = leerEtiquetas(EQUIDAD)!;
  const cambio = (partido: string, antes: unknown, ahora: unknown) => {
    const p = propuesta(partido, 'cambios', 'Cambia de postura sobre el peaje.', 'https://medio.es/peaje', { pregunta: 'Q5' });
    Object.assign(p.item, { antes, ahora });
    return p as never;
  };
  const bulo = (partido: string, matiz: string, veredicto: string) =>
    propuesta(partido, 'verificacion', 'Newtral desmiente el vídeo.', 'https://newtral.es/x', {
      pregunta: 'Q6',
      item: { texto: 'Newtral desmiente el vídeo.', estado: 'VERIFICADO', matiz, bulo: true, veredicto, fuentes: [{ medio: 'Newtral', url: 'https://newtral.es/x' }] },
    }) as never;

  it('reads the table from the text of equidad.ts, with single- and double-quoted keys', () => {
    expect(etiquetas).toEqual({
      'Maldita.es': { Falso: 'Engañoso', Alerta: 'Engañoso', Verdadero: 'Respaldado', Contexto: 'Matizable' },
      Newtral: { Falso: 'Engañoso' },
      Verificat: { "T'ho expliquem": 'Matizable', 'No comprovable': 'Sin datos' },
    });
    expect(leerEtiquetas('export const OTRA = {};')).toBeUndefined();
    expect(leerEtiquetas('export const VEREDICTO_POR_ETIQUETA = { Newtral: { Falso: Engañoso() } };')).toBeUndefined();
  });

  it('refuses a cambios item whose antes or ahora is not text, the same for pp and vox', () => {
    const objeto = { texto: 'Antes defendía el peaje.', fuente: 'https://medio.es/peaje' };
    const pp = motivoRechazo(cambio('pp', objeto, 'Ahora lo rechaza.'), FECHA);
    expect(pp).toBe('cambios: antes y ahora son texto; sus fuentes van en fuentes');
    expect(motivoRechazo(cambio('vox', objeto, 'Ahora lo rechaza.'), FECHA)).toBe(pp);
    expect(motivoRechazo(cambio('vox', 'Antes lo defendía.', objeto), FECHA)).toBe(pp);
    expect(motivoRechazo(cambio('pp', 'Antes lo defendía.', ' '), FECHA)).toBe(pp);
    expect(motivoRechazo(cambio('pp', 'Antes lo defendía.', 'Ahora lo rechaza.'), FECHA)).toBeUndefined();
  });

  it('checks a stated fact-checker label against the table: mapped and right, unmapped, wrong veredicto', () => {
    expect(motivoRechazo(bulo('pp', 'Newtral lo califica de «Falso».', 'Engañoso'), FECHA, undefined, etiquetas)).toBeUndefined();
    expect(motivoRechazo(bulo('vox', "Verificat lo califica de «T'ho expliquem».", 'Matizable'), FECHA, undefined, etiquetas)).toBeUndefined();
    const sinTabla = 'Newtral «Bulo»: etiqueta sin correspondencia en VEREDICTO_POR_ETIQUETA (apps/29n/src/lib/equidad.ts): añádela en el sitio y repite desde preparar';
    expect(motivoRechazo(bulo('pp', 'Newtral lo califica de «Bulo».', 'Engañoso'), FECHA, undefined, etiquetas)).toBe(sinTabla);
    expect(motivoRechazo(bulo('vox', 'Newtral lo califica de «Bulo».', 'Engañoso'), FECHA, undefined, etiquetas)).toBe(sinTabla);
    expect(motivoRechazo(bulo('vox', 'Newtral lo califica de «Falso».', 'Matizable'), FECHA, undefined, etiquetas)).toBe('Newtral «Falso» corresponde al veredicto Engañoso, no Matizable');
    // A matiz without a stated label, and no table at all, are not checked.
    expect(motivoRechazo(bulo('pp', 'Según el relato de Newtral.', 'Matizable'), FECHA, undefined, etiquetas)).toBeUndefined();
    expect(motivoRechazo(bulo('pp', 'Newtral lo califica de «Bulo».', 'Engañoso'), FECHA)).toBeUndefined();
  });

  it('fusionar reads the table from the site, rejects on the usual path, and never writes the site file', async () => {
    const lib = join(sitio, 'apps', '29n', 'src', 'lib');
    await mkdir(lib, { recursive: true });
    await writeFile(join(lib, 'equidad.ts'), EQUIDAD);
    const objeto = { texto: 'Antes defendía el peaje.', fuente: 'https://medio.es/peaje' };
    await writeFile(
      join(carpeta, 'a.json'),
      JSON.stringify([bulo('pp', 'Newtral lo califica de «Falso».', 'Engañoso'), bulo('vox', 'Newtral lo califica de «Bulo».', 'Engañoso'), cambio('pp', objeto, 'Ahora lo rechaza.'), cambio('vox', objeto, 'Ahora lo rechaza.')]),
    );
    const aviso = vi.spyOn(console, 'error').mockImplementation(() => {});
    const plan = await fusionar({ sitio, carpeta, fecha: FECHA, escribir: false });
    expect(aviso).not.toHaveBeenCalled();
    aviso.mockRestore();
    expect(plan.rechazados.map((r) => [r.indice, r.motivo.split(':')[0]])).toEqual([
      [1, 'Newtral «Bulo»'],
      [2, 'cambios'],
      [3, 'cambios'],
    ]);
    expect(plan.cambios.map((c) => [c.partido, c.añadidos.length])).toEqual([['pp', 1]]);
    expect(await readFile(join(lib, 'equidad.ts'), 'utf8')).toBe(EQUIDAD);
  });

  it('without equidad.ts, skips the label check with one aviso line (the site build still makes it)', async () => {
    await writeFile(join(carpeta, 'a.json'), JSON.stringify([bulo('vox', 'Newtral lo califica de «Bulo».', 'Engañoso')]));
    const aviso = vi.spyOn(console, 'error').mockImplementation(() => {});
    const plan = await fusionar({ sitio, carpeta, fecha: FECHA, escribir: false });
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0]![0])).toMatch(/^aviso: no se pudo leer VEREDICTO_POR_ETIQUETA/);
    aviso.mockRestore();
    expect(plan.rechazados).toEqual([]);
    // Given explicitly, the table is used and nothing is read.
    const conTabla = await fusionar({ sitio, carpeta, fecha: FECHA, escribir: false, etiquetas: leerEtiquetas(EQUIDAD) });
    expect(conTabla.rechazados.map((r) => r.motivo)).toEqual([expect.stringMatching(/sin correspondencia/)]);
  });
});
