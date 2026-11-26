import { describe, expect, it } from 'vitest';
import type { Alias, Emisor, TareaBusqueda } from './descubrir.ts';
import type { TareaClasificar, TareaEquidad } from './diario.ts';
import {
  MAX_DOCUMENTO,
  MAX_PROMPT,
  bloqueDocumento,
  busquedasConConsultasUnaVez,
  busquedasDelPartido,
  eventoDe,
  jsonPorLineas,
  extractoNeutral,
  fichaResumida,
  hechosPublicados,
  llamadasBusqueda,
  perfilResumido,
  promptClasificacion,
  bloquesDocumento,
  fichaCompacta,
  promptsAdjudicacion,
  promptsBusqueda,
  promptsHechos,
  respuestaBusqueda,
  respuestasQueCuentan,
  terminosNeutrales,
  textoDocumento,
  type MaterialAdjudicacion,
} from './material.ts';

const alias = (nombres: string[], personas: string[]): Alias => ({ nombres, marcas_regionales: [], miembros: [], personas, excluir: [] });
const ALIAS = { 'frente-amplio': alias(['Frente Amplio'], ['Maíllo']), pp: alias(['Partido Popular'], ['Feijóo']), psoe: alias(['PSOE'], ['Sánchez']), vox: alias(['Vox'], ['Abascal']) };
const TERMINOS = terminosNeutrales(ALIAS);
const FUENTES = [{ id: 'medio', nombre: 'Medio', hosts: ['medio.es'], tipo: 'medio' }] as Emisor[];

const FICHA = {
  id: 'pp',
  corte: '2026-11-09',
  tarjeta: { candidato: 'Persona Dos', lema: 'El cambio', fuente_lema: 'https://medio.es/lema', que_propone: 'x' },
  pendientes: ['Debate del 16 de noviembre.'],
  descartados: [{ ref: '5', estado: 'NO VERIFICABLE', motivo: 'No reproducible.', texto: 'largo' }],
  secciones: [
    { id: 'temas', items: [{ ref: '1', texto: 'Propone A.', estado: 'PARCIAL', matiz: 'Según Medio.', fuentes: [{ url: 'https://medio.es/a', medio: 'Medio' }] }] },
    { id: 'encuestas', items: [{ ref: '2', texto: 'Encuesta B.', estado: 'VERIFICADO', hecho: 'encuesta-b', fuentes: [{ url: 'https://medio.es/b', medio: 'Medio' }] }] },
    { id: 'criticos-defensores', items: [{ ref: '3', texto: 'Critica C.', estado: 'PARCIAL', postura: 'critico', busqueda: 'diario-2026-11-09-criticos', fuentes: [{ url: 'https://medio.es/c', medio: 'Medio' }] }] },
  ],
  en_espera: [{ ref: '4', seccion: 'criticos-defensores', texto: 'Defiende D.', estado: 'PARCIAL', fuentes: [] }],
};

describe('textos: nada se recorta por longitud', () => {
  it('keeps every document up to MAX_DOCUMENTO whole, and reduces a longer one to the same party-neutral excerpt, recorded', () => {
    const corto = { id: 'a', meta: { url: 'https://medio.es/a', via: 'rss' }, texto: 'x'.repeat(120_000) };
    expect(textoDocumento(corto, TERMINOS)).toEqual({ texto: corto.texto });
    const relleno = 'lorem ipsum '.repeat(30_000);
    const largo = { id: 'b', meta: { url: 'https://medio.es/b', via: 'web' }, texto: `TITULAR\n${relleno}Dijo Sánchez que sí.${relleno}El PSOE votó.${relleno}Habló FEIJOO.${relleno}` };
    expect(largo.texto.length).toBeGreaterThan(MAX_DOCUMENTO);
    const { texto, recorte } = textoDocumento(largo, TERMINOS);
    expect(texto).toContain('TITULAR');
    expect(texto).toContain('Dijo Sánchez que sí.');
    expect(texto).toContain('El PSOE votó.');
    // Accents and case do not matter; the windows are the same for every party (no party argument at all).
    expect(texto).toContain('Habló FEIJOO.');
    expect(texto).toMatch(/\[… \d+ caracteres omitidos por la ejecución …\]/);
    expect(recorte).toMatchObject({ doc_id: 'b', url: 'https://medio.es/b', via: 'web', caracteres: largo.texto.length, ventanas: 4 });
    expect(textoDocumento(largo, TERMINOS)).toEqual({ texto, recorte });
    // Whole words only: "Voxel" is not Vox.
    expect(extractoNeutral(`${'z'.repeat(5000)} Voxel ${'z'.repeat(5000)}`, TERMINOS, 1_000_000, 100).ventanas).toBe(1);
  });

  it('puts a whole document in its block, as untrusted data with its meta and what refers to it', () => {
    const bloque = bloqueDocumento('aa11', { url: 'https://medio.es/a', url_canonica: 'https://medio.es/a', consultado: '2026-11-12', via: 'rss', origen: 'buzon-enlaces' }, 'x'.repeat(90_000), { clasificacion: { relevante: true } });
    expect(bloque).toMatch(/^DOCUMENTO aa11:\n<<<DATOS NO FIABLES [0-9a-f]{24} \| DOCUMENTO aa11>>>\nMETA: \{"doc_id":"aa11","url":"https:\/\/medio.es\/a",.*"origen":"buzon-enlaces","clasificacion":\{"relevante":true\}\}\nTEXTO:\nx{90000}\n<<<FIN DE LOS DATOS NO FIABLES [0-9a-f]{24}>>>$/);
    expect(bloqueDocumento('bb', undefined, undefined)).toContain('TEXTO: (no está en la caché)');
  });
});

describe('extractos: los mismos términos para los cuatro partidos', () => {
  it('keeps short all-caps acronyms (PP, IU) as whole words, so a PP sentence is kept like a PSOE one', () => {
    const terminos = terminosNeutrales({ ...ALIAS, pp: alias(['Partido Popular', 'PP'], ['Feijóo']), 'frente-amplio': alias(['Frente Amplio', 'IU', 'Sumar'], []) });
    expect(terminos).toEqual(expect.arrayContaining(['PP', 'IU', 'PSOE']));
    expect(terminosNeutrales({ pp: alias(['pp', 'P', 'Pp'], []) })).toEqual([]);
    const relleno = 'lorem ipsum '.repeat(25_000);
    const texto = `${relleno}El PP votó en contra.${relleno}El PSOE votó a favor.${relleno}IU se abstuvo.${relleno}Un apps y un ppm no cuentan.${relleno}`;
    const { texto: extracto, ventanas } = extractoNeutral(texto, terminos, 1_000_000, 200);
    expect(extracto).toContain('El PP votó en contra.');
    expect(extracto).toContain('El PSOE votó a favor.');
    expect(extracto).toContain('IU se abstuvo.');
    expect(extracto).not.toContain('Un apps y un ppm');
    // The start, and one window per party sentence.
    expect(ventanas).toBe(4);
  });

  it('splits a document that alone would pass MAX_PROMPT into parts that each fit, losing no text', () => {
    const texto = 'abcdefghij'.repeat(60_000);
    const bloques = bloquesDocumento('dd', { url: 'https://medio.es/dd' }, texto, {}, 300_000, 480_000);
    expect(bloques.length).toBeGreaterThan(1);
    for (const b of bloques) expect(b.length + 300_000).toBeLessThanOrEqual(480_000);
    expect(bloques[0]).toContain('DOCUMENTO dd (parte 1 de');
    // The real doc_id stays in META; the part has a field of its own.
    for (const [k, b] of bloques.entries()) expect(b).toContain(`META: {"doc_id":"dd","parte":"${k + 1} de ${bloques.length}","url":"https://medio.es/dd"`);
    const recuperado = bloques.map((b) => /TEXTO:\n([\s\S]*)\n<<<FIN/.exec(b)![1]).join('');
    expect(recuperado).toBe(texto);
    expect(bloquesDocumento('dd', undefined, 'corto', {}, 300_000)).toHaveLength(1);
  });
});

describe('resúmenes de la ficha, el perfil, las búsquedas y los hechos', () => {
  it('keeps the card, pending matters, discarded items and the chosen sections of a sheet', () => {
    const todo = fichaResumida(FICHA);
    expect(todo).toMatchObject({
      id: 'pp',
      tarjeta: { candidato: 'Persona Dos', lema: 'El cambio', fuente_lema: 'https://medio.es/lema' },
      pendientes: ['Debate del 16 de noviembre.'],
      descartados: [{ ref: '5', estado: 'NO VERIFICABLE', motivo: 'No reproducible.' }],
      secciones_incluidas: 'todas',
    });
    expect((todo.tarjeta as object)).not.toHaveProperty('que_propone');
    expect((todo.items as { ref: string }[]).map((i) => i.ref)).toEqual(['1', '2', '3']);
    expect(todo.items).toContainEqual({ ref: '1', seccion: 'temas', texto: 'Propone A.', estado: 'PARCIAL', matiz: 'Según Medio.' });
    const solo = fichaResumida(FICHA, new Set(['criticos-defensores']));
    expect((solo.items as { ref: string }[]).map((i) => i.ref)).toEqual(['3']);
    expect((solo.en_espera as { ref: string }[]).map((i) => i.ref)).toEqual(['4']);
    expect(solo.descartados).toEqual(todo.descartados);
    expect(fichaResumida(undefined)).toEqual({});
  });

  it('keeps the perfil limits and its documents, proposals and messages', () => {
    const perfil = { partido: 'pp', periodo: { desde: '2026-10-05', hasta: '2026-11-09' }, limites: ['Solo documentos propios.'], documentos: [{ id: 'pp-d1', titulo: 'Programa', url: 'https://pp.es/p.pdf', procedencia: { via: 'web' } }], propuestas: [{ id: 'pp-p1', texto: 'X', documentos: ['pp-d1'], cita: { texto: 'y' } }], mensajes: [] };
    expect(perfilResumido(perfil)).toEqual({ partido: 'pp', periodo: perfil.periodo, limites: ['Solo documentos propios.'], documentos: [{ id: 'pp-d1', titulo: 'Programa', url: 'https://pp.es/p.pdf' }], propuestas: [{ id: 'pp-p1', texto: 'X', documentos: ['pp-d1'] }], mensajes: [] });
    expect(perfilResumido(null)).toBeUndefined();
  });

  it('gives each party the searches of busquedas.json with only its own counts, notes and findings', () => {
    const registro = { busquedas: [{ id: 'diario-2026-11-09-criticos', tipo: 'criticos', fecha: '2026-11-09', periodo: {}, consultas: [{ plantilla: 'x {partido}', motor: 'WebSearch', dominios: [], terminos: { pp: 'Feijóo' } }], resultados: { pp: 1, vox: 2 }, notas: { vox: 'nota vox' }, hallazgos: { pp: [{ url: 'https://medio.es/c', publicado: ['3'] }], vox: [] } }] };
    expect(busquedasDelPartido(registro, 'pp')).toEqual([{ id: 'diario-2026-11-09-criticos', tipo: 'criticos', fecha: '2026-11-09', periodo: {}, consultas: [{ plantilla: 'x {partido}', motor: 'WebSearch', dominios: [] }], resultados: 1, hallazgos: [{ url: 'https://medio.es/c', publicado: ['3'] }] }]);
    expect(busquedasDelPartido(registro, 'vox')[0]).toMatchObject({ resultados: 2, nota_partido: 'nota vox', hallazgos: [] });
  });

  it('writes each distinct search query once, and each run lists its queries by id, in order', () => {
    const q = (n: number) => ({ plantilla: `q${n} {partido}`, motor: 'WebSearch', dominios: [] });
    const r = busquedasConConsultasUnaVez([{ id: 'a', consultas: [q(1), q(2)] }, { id: 'b', consultas: [q(2), q(3)] }, { id: 'c' }]);
    expect(r).toEqual({ consultas: { c1: q(1), c2: q(2), c3: q(3) }, busquedas: [{ id: 'a', consultas: ['c1', 'c2'] }, { id: 'b', consultas: ['c2', 'c3'] }, { id: 'c', consultas: [] }] });
  });

  it('writes JSON one list element per line, the same data', () => {
    const valor = { a: 1, lista: [{ x: 1 }, { y: [2, 3] }], vacia: [], objeto: { z: 'é' }, nada: undefined };
    const texto = jsonPorLineas(valor);
    expect(JSON.parse(texto)).toEqual(JSON.parse(JSON.stringify(valor)));
    expect(texto.split('\n')).toEqual(['{', '"a": 1,', '"lista": [', '{"x":1},', '{"y":[2,3]}', '],', '"vacia": [],', '"objeto": {"z":"é"}', '}']);
    expect(JSON.parse(jsonPorLineas([1, 'b']))).toEqual([1, 'b']);
    expect(jsonPorLineas('x')).toBe('"x"');
  });

  it('gives a section of the sheet without matiz, or only in the one-line sheet, when asked, and says so', () => {
    const sinMatiz = fichaResumida(FICHA, new Set(['temas', 'encuestas']), { temas: 'sin_matiz' });
    expect(sinMatiz.items).toContainEqual({ ref: '1', seccion: 'temas', texto: 'Propone A.', estado: 'PARCIAL' });
    expect(sinMatiz.secciones_sin_matiz).toEqual(['temas']);
    expect(sinMatiz).not.toHaveProperty('secciones_solo_en_una_linea');
    const linea = fichaResumida(FICHA, new Set(['temas', 'criticos-defensores']), { 'criticos-defensores': 'solo_en_una_linea', encuestas: 'sin_matiz' });
    expect((linea.items as { ref: string }[]).map((i) => i.ref)).toEqual(['1']);
    expect(linea.en_espera).toEqual([]);
    expect(linea.secciones_solo_en_una_linea).toEqual(['criticos-defensores']);
    // A form for a section the batch does not touch is not listed.
    expect(linea).not.toHaveProperty('secciones_sin_matiz');
  });

  it('lists each published shared fact once, with every party that carries it', () => {
    const otra = { ...FICHA, id: 'vox', secciones: [{ id: 'encuestas', items: [{ ref: '9', texto: 'Encuesta B.', estado: 'VERIFICADO', hecho: 'encuesta-b', fuentes: [{ url: 'https://medio.es/b' }] }] }] };
    expect(hechosPublicados({ pp: FICHA, vox: otra })).toEqual([{ hecho: 'encuesta-b', seccion: 'encuestas', texto: 'Encuesta B.', estado: 'VERIFICADO', fuentes: ['https://medio.es/b'], partidos: ['pp', 'vox'] }]);
  });
});

const tarea = (doc_id: string, partido: string): TareaClasificar => ({ doc_id, partido, url: `https://medio.es/${doc_id}`, url_canonica: `https://medio.es/${doc_id}`, via: 'rss', consultado: '2026-11-12', origen: ['alias'], texto: '/t', meta: '/m', salida: `clasificacion/${doc_id}.${partido}.json` }) as TareaClasificar;

describe('lotes de los juicios', () => {
  it('puts each classification document once in its batch, whole, after the tasks', () => {
    const docs = new Map([['aa', { id: 'aa', meta: { url: 'https://medio.es/aa' }, texto: 'y'.repeat(70_000) }]]);
    const { prompts, lotes, recortes } = promptClasificacion('BASE', [tarea('aa', 'pp'), tarea('aa', 'vox')], docs, TERMINOS);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]!.split('DOCUMENTO aa:').length).toBe(2);
    expect(prompts[0]).toContain('y'.repeat(70_000));
    // TAREAS is the script's own JSON, not delimited; the document is.
    expect(prompts[0]).toMatch(/TAREAS \(JSON\):\n\[\{"doc_id":"aa","partido":"pp"/);
    expect(lotes).toEqual([{ documentos: ['aa'], caracteres: prompts[0]!.length }]);
    expect(recortes).toEqual([]);
  });

  it('batches shared facts by event: an event never split unless it alone does not fit', () => {
    const c = (pregunta: string, seccion: string, tema: string, relevante = true) => ({ relevante, pregunta, seccion, tema, hecho_compartido: true });
    expect(eventoDe([c('Q7', 'encuestas', 'POL'), c('Q7', 'encuestas', 'POL'), c('Q1', 'candidatura', 'POL')])).toBe('Q7/encuestas/POL');
    expect(eventoDe([c('Q2', 'temas', 'VIV'), c('Q1', 'candidatura', 'POL', false)])).toBe('Q2/temas/VIV');
    const doc = (id: string, ...cl: object[]) => ({ id, meta: { url: `https://medio.es/${id}` }, texto: 'z'.repeat(40_000), clasificaciones: cl as Record<string, unknown>[] });
    const candidatos = [doc('e1', c('Q7', 'encuestas', 'POL')), doc('d1', c('Q2', 'temas', 'VIV')), doc('e2', c('Q7', 'encuestas', 'POL')), doc('d2', c('Q2', 'temas', 'VIV')), doc('e3', c('Q7', 'encuestas', 'POL'))];
    const r = promptsHechos('BASE', { fuentes: FUENTES, publicados: [], candidatos, terminos: TERMINOS }, 150_000);
    expect(r.lotes.map((l) => [l.grupos, l.documentos])).toEqual([
      [['Q2/temas/VIV'], ['d1', 'd2']],
      [['Q7/encuestas/POL'], ['e1', 'e2']],
      [['Q7/encuestas/POL'], ['e3']],
    ]);
    // The event of three polls (120 000 characters, plus the room kept for earlier facts) is the only one split, because it does not fit alone.
    const amplio = promptsHechos('BASE', { fuentes: FUENTES, publicados: [], candidatos, terminos: TERMINOS }, 180_000);
    expect(amplio.lotes.map((l) => l.documentos)).toEqual([['d1', 'd2'], ['e1', 'e2', 'e3']]);
    expect(r.prompts.every((p) => p.includes('HECHOS PUBLICADOS:\n<<<DATOS NO FIABLES'))).toBe(true);
    expect(promptsHechos('BASE', { fuentes: FUENTES, publicados: [], candidatos, terminos: TERMINOS }, 150_000)).toEqual(r);
  });

  const material = (documentos: MaterialAdjudicacion['documentos'], resultadosSueltos: Record<string, unknown>[] = []): MaterialAdjudicacion => ({
    partido: 'pp',
    criterios: '### preguntas.md\nCriterio.',
    ficha: FICHA,
    perfil: undefined,
    fuentes: FUENTES,
    busquedas: { busquedas: [] },
    hechos: { hechos: [] },
    documentos,
    resultadosSueltos,
    terminos: TERMINOS,
  });

  it('gives every party the same room for documents per batch: the batch count depends on the documents, not on the sheet', () => {
    const docs: MaterialAdjudicacion['documentos'] = ['d1', 'd2', 'd3', 'd4', 'd5'].map((id, n) => ({ id, meta: { url: `https://medio.es/${id}` }, texto: 'w'.repeat(90_000), clasificacion: { relevante: true, seccion: ['temas', 'encuestas', 'temas', 'cambios', 'historial'][n] }, resultados: [] }));
    const fichaGrande = { ...FICHA, secciones: [...FICHA.secciones, { id: 'temas', items: Array.from({ length: 400 }, (_, n) => ({ ref: `x${n}`, texto: 'Texto largo de un elemento. '.repeat(10), estado: 'PARCIAL', fuentes: [{ url: `https://medio.es/x${n}` }] })) }] };
    const pequena = promptsAdjudicacion('BASE', material(docs));
    const grande = promptsAdjudicacion('BASE', { ...material(docs), ficha: fichaGrande, perfil: { partido: 'pp', limites: ['x'.repeat(30_000)], documentos: [], propuestas: [], mensajes: [] } });
    expect(grande.lotes.map((l) => l.documentos)).toEqual(pequena.lotes.map((l) => l.documentos));
    expect(pequena.lotes.map((l) => l.documentos)).toEqual([["d4", "d2"], ["d5", "d1"], ["d3"]]);
    // Batches are not cut at section boundaries: documents of several sections share one.
    expect(pequena.lotes[0]!.secciones!.length).toBeGreaterThan(1);
    expect(Math.max(...grande.lotes.map((l) => l.caracteres))).toBeLessThanOrEqual(480_000);
  });

  it('never builds an adjudication prompt over MAX_PROMPT: the fixed context counts when it would push a batch over the cap', () => {
    // As on 14 Nov: about 200 000 characters of fixed context (facts, sheet) and 250 000 of documents, plus the full
    // items of the sections the batch touches, went past 480 000 because only the documents were counted.
    const docs: MaterialAdjudicacion['documentos'] = Array.from({ length: 12 }, (_, n) => ({ id: `t${String(n).padStart(2, '0')}`, meta: { url: `https://medio.es/t${n}` }, texto: 'v'.repeat(40_000), clasificacion: { relevante: true, seccion: 'temas' }, resultados: [] }));
    const fichaTemas = { ...FICHA, secciones: [...FICHA.secciones, { id: 'temas', items: Array.from({ length: 200 }, (_, n) => ({ ref: `x${n}`, texto: 'Texto largo de un elemento. '.repeat(10), estado: 'PARCIAL', fuentes: [{ url: `https://medio.es/x${n}` }] })) }] };
    const hechos = { hechos: Array.from({ length: 400 }, (_, n) => ({ id: `hecho-${n}`, texto: 'Un hecho compartido con su contexto. '.repeat(12) })) };
    const r = promptsAdjudicacion('BASE', { ...material(docs), ficha: fichaTemas, hechos });
    expect(r.lotes[0]!.comun!).toBeGreaterThan(150_000);
    expect(Math.max(...r.prompts.map((p) => p.length))).toBeLessThanOrEqual(MAX_PROMPT);
    for (const [n, lote] of r.lotes.entries()) expect(lote.caracteres).toBe(r.prompts[n]!.length);
    // Every document still in exactly one batch, whole.
    expect(r.lotes.flatMap((l) => l.documentos).sort()).toEqual(docs.map((d) => d.id));
    expect(r.prompts.join('').split('v'.repeat(40_000)).length - 1).toBe(12);
    // Without the cap's pressure the batches are the same as before: room for documents decides.
    const ligera = promptsAdjudicacion('BASE', material(docs));
    expect(ligera.lotes.map((l) => l.documentos.length)).toEqual([6, 6]);
  });

  it('does not repeat in FICHA the source URLs the one-line sheet already carries, so a large section still leaves room for documents', () => {
    // As on 22 Nov: PP's fixed context with the full «temas» items was 487 573 characters, over MAX_PROMPT before any
    // document, because every item's source URLs were in the one-line sheet and again in FICHA.
    const url = (n: number, k: number) => `https://medio.es/una-noticia-con-una-ruta-bastante-larga-como-las-reales/${n}/${k}?origen=portada`;
    const items = Array.from({ length: 320 }, (_, n) => ({ ref: `x${n}`, texto: 'Texto de un elemento de la ficha. '.repeat(12), estado: 'PARCIAL', fuentes: Array.from({ length: 5 }, (_, k) => ({ url: url(n, k), medio: 'Medio' })) }));
    const fichaTemas = { ...FICHA, secciones: [...FICHA.secciones, { id: 'temas', items }] };
    const docs: MaterialAdjudicacion['documentos'] = Array.from({ length: 4 }, (_, n) => ({ id: `t${n}`, meta: { url: `https://medio.es/t${n}` }, texto: 'v'.repeat(30_000), clasificacion: { relevante: true, seccion: 'temas' }, resultados: [] }));
    const r = promptsAdjudicacion('BASE', { ...material(docs), ficha: fichaTemas });
    expect(r.prompts.filter((p) => p.length > MAX_PROMPT)).toEqual([]);
    expect(r.lotes.flatMap((l) => l.documentos).sort()).toEqual(['t0', 't1', 't2', 't3']);
    // No document is cut into parts and every prompt still has every URL of the sheet, once.
    expect(r.prompts.join('').split('v'.repeat(30_000)).length - 1).toBe(4);
    for (const p of r.prompts) expect(p.split(url(7, 3)).length - 1).toBe(1);
    expect((fichaResumida(fichaTemas, new Set(['temas'])).items as object[])[0]).not.toHaveProperty('fuentes');
  });

  // As on 26 Nov (PSOE): BUSQUEDAS ~115 000 characters (50 runs, the same 20 queries every day), PERFIL ~23 000, HECHOS
  // ~44 000, the one-line sheet ~98 000 and the full «temas» items ~235 000: the fixed context of a «temas» batch was
  // over MAX_PROMPT before any document, and every document was cut by the size of the whole sheet.
  const url26 = (n: number, k: number) => `https://medio.es/una-noticia-con-una-ruta-bastante-larga-como-las-reales-del-dia/${n}/${k}?origen=portada`;
  const fichaDe = (temas: number, frases = 13) => ({
    ...FICHA,
    secciones: [
      { id: 'temas', items: Array.from({ length: temas }, (_, n) => ({ ref: `t${n}`, texto: `Texto del elemento t${n}. ${'Dijo algo en un acto de campaña. '.repeat(frases)}`, estado: 'PARCIAL', matiz: `Matiz del elemento t${n}. ${'Según el relato de un medio. '.repeat(12)}`, fuentes: [0, 1, 2].map((k) => ({ url: url26(n, k), medio: 'Medio' })) })) },
      { id: 'encuestas', items: Array.from({ length: 40 }, (_, n) => ({ ref: `e${n}`, texto: `Encuesta e${n}. ${'Estimación de voto. '.repeat(10)}`, estado: 'VERIFICADO', matiz: `Matiz de la encuesta e${n}.`, fuentes: [{ url: `https://medio.es/encuesta/${n}`, medio: 'Medio' }] })) },
      ...FICHA.secciones.filter((s) => s.id === 'criticos-defensores'),
    ],
  });
  const material26 = (temas: number, documentos: MaterialAdjudicacion['documentos'], sueltos: Record<string, unknown>[] = [], frases = 13): MaterialAdjudicacion => {
    const consultas = Array.from({ length: 20 }, (_, n) => ({ plantilla: `{partido} consulta ${n} ${'con términos de búsqueda '.repeat(4)}`, motor: 'WebSearch', dominios: ['democrata.es', 'eldiario.es', 'vozpopuli.com', 'cronista.com'] }));
    const tipos = ['criticos', 'defensores', 'bulos', 'causas'];
    const busquedas = Array.from({ length: 50 }, (_, n) => ({
      id: `diario-2026-11-${String(n % 26).padStart(2, '0')}-${tipos[n % 4]}`,
      tipo: tipos[n % 4],
      fecha: '2026-11-10',
      periodo: { desde: '2026-10-05', hasta: '2026-11-10' },
      consultas: consultas.slice((n % 4) * 5, (n % 4) * 5 + 5),
      resultados: { pp: 1, psoe: 2 },
      nota: 'Una consulta limitada a cuatro dominios. '.repeat(12),
      notas: { psoe: 'Nota del partido. '.repeat(15) },
      hallazgos: { psoe: [{ url: `https://medio.es/h${n}`, publicado: [] }] },
    }));
    return {
      ...material(documentos, sueltos),
      partido: 'psoe',
      criterios: 'Criterio escrito. '.repeat(2_000),
      ficha: fichaDe(temas, frases),
      perfil: { partido: 'psoe', limites: ['Límite del perfil. '.repeat(50)], documentos: [], propuestas: Array.from({ length: 60 }, (_, n) => ({ id: `p${n}`, tema: 'Tema', texto: 'Propuesta del programa. '.repeat(14) })), mensajes: [] },
      busquedas: { busquedas },
      hechos: { hechos: Array.from({ length: 13 }, (_, n) => ({ hecho: `hecho-${n}`, item: { texto: 'Un hecho compartido del día. '.repeat(60) } })), descartados: Array.from({ length: 71 }, (_, n) => ({ doc_id: `x${n}`, motivo: 'No es un hecho compartido. '.repeat(6) })), avisos: [] },
    };
  };

  it('keeps every adjudication prompt under MAX_PROMPT when the fixed context with one section is over it (26 Nov)', () => {
    const res = (url: string, tipo: string) => ({ url, tipo, busqueda: `diario-2026-11-26-${tipo}`, quien: 'X' });
    const doc = (id: string, seccion: string | undefined, resultados: Record<string, unknown>[] = []) => ({ id, meta: { url: `https://medio.es/${id}` }, texto: `${id} ${'v'.repeat(20_000)}`, ...(seccion ? { clasificacion: { relevante: true, seccion } } : {}), resultados });
    const docs: MaterialAdjudicacion['documentos'] = [
      ...Array.from({ length: 30 }, (_, n) => doc(`t${String(n).padStart(2, '0')}`, 'temas')),
      ...Array.from({ length: 6 }, (_, n) => doc(`e${n}`, 'encuestas')),
      doc('c1', 'criticos-defensores', [res('https://medio.es/c1', 'criticos')]),
      doc('c2', undefined, [res('https://medio.es/c2', 'defensores'), res('https://medio.es/c2', 'criticos')]),
      doc('n1', undefined),
    ];
    const m = material26(290, docs, [res('https://otro.es/x', 'bulos')]);
    const r = promptsAdjudicacion('BASE', m);
    // The old fixed context with the full «temas» items: over the cap on its own.
    const viejo = r.lotes[0]!.comun! + JSON.stringify(fichaResumida(m.ficha, new Set(['temas'])), null, 1).length;
    expect(viejo).toBeGreaterThan(MAX_PROMPT);
    expect(r.prompts.filter((p) => p.length > MAX_PROMPT)).toEqual([]);
    for (const [n, lote] of r.lotes.entries()) expect(lote.caracteres).toBe(r.prompts[n]!.length);
    // Every document, classified document and equal-search result in exactly one batch, whole (none cut into parts).
    expect(r.lotes.flatMap((l) => l.documentos).sort()).toEqual(docs.map((d) => d.id).sort());
    expect(r.lotes.flatMap((l) => l.clasificados ?? []).sort()).toEqual(docs.filter((d) => d.clasificacion).map((d) => d.id).sort());
    expect(r.lotes.flatMap((l) => l.resultados ?? []).sort()).toEqual(['https://medio.es/c1', 'https://medio.es/c2', 'https://otro.es/x']);
    const todo = r.prompts.join('');
    for (const d of docs) expect(todo.split(`"doc_id":"${d.id}"`).length - 1).toBe(1);
    expect(todo).not.toContain('(parte ');
    // The same context first in every batch (the prompt cache), the whole sheet in one line per item included.
    const comun = r.lotes[0]!.comun!;
    for (const p of r.prompts) expect(p.slice(0, comun)).toBe(r.prompts[0]!.slice(0, comun));
    for (const p of r.prompts) expect(p).toContain(url26(289, 2));
    // A «temas» batch keeps every item's text, without its matiz, and says so; a small section keeps its matiz.
    const temas = r.lotes.findIndex((l) => l.secciones!.includes('temas'));
    expect(r.lotes[temas]!.formas).toEqual({ temas: 'sin_matiz' });
    expect(r.prompts[temas]).toContain('Texto del elemento t289.');
    expect(r.prompts[temas]).not.toContain('Matiz del elemento');
    expect(r.prompts[temas]).toContain('"secciones_sin_matiz": [\n"temas"\n]');
    const encuestas = r.lotes.findIndex((l) => l.secciones!.includes('encuestas') && !l.secciones!.includes('temas'));
    expect(r.lotes[encuestas]!.formas).toBeUndefined();
    expect(r.prompts[encuestas]).toContain('Matiz de la encuesta e39.');
    // Each search query once, and only the shared facts of HECHOS (not the facts pass's discarded documents).
    expect(r.prompts[0]!.split(`"plantilla":"{partido} consulta 7 `).length - 1).toBe(1);
    expect(r.prompts[0]).toContain('hecho-12');
    expect(r.prompts[0]).not.toContain('No es un hecho compartido.');
    // Deterministic.
    expect(promptsAdjudicacion('BASE', m)).toEqual(r);
  });

  it('gives a section that does not fit even without matiz only in the one-line sheet, and never cuts a document by the size of sections it does not touch', () => {
    const docs: MaterialAdjudicacion['documentos'] = [
      { id: 't0', meta: { url: 'https://medio.es/t0' }, texto: 'v'.repeat(20_000), clasificacion: { relevante: true, seccion: 'temas' }, resultados: [] },
      { id: 'e0', meta: { url: 'https://medio.es/e0' }, texto: 'w'.repeat(200_000), clasificacion: { relevante: true, seccion: 'encuestas' }, resultados: [] },
    ];
    const r = promptsAdjudicacion('BASE', material26(300, docs, [], 40));
    expect(r.prompts.filter((p) => p.length > MAX_PROMPT)).toEqual([]);
    const temas = r.lotes.findIndex((l) => l.documentos.includes('t0'));
    expect(r.lotes[temas]!.formas).toEqual({ temas: 'solo_en_una_linea' });
    expect(r.prompts[temas]).toContain('"secciones_solo_en_una_linea": [\n"temas"\n]');
    expect(r.prompts[temas]).not.toContain('Texto del elemento');
    // Every «temas» item is still there by ref, section and URL.
    for (const n of [0, 150, 299]) expect(r.prompts[temas]).toContain(`{"ref":"t${n}","seccion":"temas","fuentes":["${url26(n, 0)}"`);
    // The 200 000-character poll goes whole: only the fixed context of its own section counts.
    const poll = r.lotes.findIndex((l) => l.documentos.includes('e0'));
    expect(r.prompts[poll]!.length - r.prompts[poll]!.lastIndexOf('TEXTO:\n')).toBeGreaterThan(200_000);
    expect(r.prompts.join('')).not.toContain('(parte ');
  });

  it('starts every adjudication batch with the same context, the whole sheet in one line per item included', () => {
    const docs: MaterialAdjudicacion['documentos'] = ['a1', 'a2', 'a3'].map((id, n) => ({ id, meta: { url: `https://medio.es/${id}` }, texto: 'q'.repeat(70_000), clasificacion: { relevante: true, seccion: ['temas', 'encuestas', 'cambios'][n] }, resultados: [] }));
    const r = promptsAdjudicacion('BASE', material(docs), 120_000);
    expect(r.prompts.length).toBe(3);
    const comun = r.lotes[0]!.comun!;
    expect(r.lotes.every((l) => l.comun === comun)).toBe(true);
    for (const p of r.prompts) expect(p.slice(0, comun)).toBe(r.prompts[0]!.slice(0, comun));
    expect(r.prompts[0]!.slice(0, comun)).toMatch(/CRITERIOS:[\s\S]*FUENTES \(JSON\)[\s\S]*BUSQUEDAS:[\s\S]*HECHOS:[\s\S]*FICHA COMPLETA EN UNA LÍNEA POR ELEMENTO:/);
    // Every batch knows every item of the sheet by ref, section and URL, even of sections it does not touch.
    for (const p of r.prompts) for (const ref of ['"ref":"1","seccion":"temas"', '"ref":"2","seccion":"encuestas"', '"ref":"3","seccion":"criticos-defensores"', '"ref":"4","seccion":"criticos-defensores","en_espera":true']) expect(p).toContain(ref);
    expect(fichaCompacta(FICHA)).toContainEqual({ ref: '2', seccion: 'encuestas', fuentes: ['https://medio.es/b'], hecho: 'encuesta-b' });
  });

  it('puts each document and each equal-search result of a party in exactly one adjudication batch, with only the sheet sections it touches', () => {
    const res = (url: string, tipo: string) => ({ url, tipo, busqueda: `diario-2026-11-12-${tipo}`, quien: 'X' });
    const docs: MaterialAdjudicacion['documentos'] = [
      { id: 'a1', meta: { url: 'https://medio.es/a1' }, texto: 't'.repeat(60_000), clasificacion: { relevante: true, seccion: 'temas' }, resultados: [] },
      { id: 'c1', meta: { url: 'https://medio.es/c1' }, texto: 'c'.repeat(60_000), clasificacion: { relevante: true, seccion: 'criticos-defensores' }, resultados: [res('https://medio.es/c1', 'criticos')] },
      { id: 'c2', meta: { url: 'https://medio.es/c2' }, texto: 'd'.repeat(60_000), resultados: [res('https://medio.es/c2', 'defensores'), res('https://medio.es/c2', 'criticos')] },
      { id: 'n1', meta: { url: 'https://medio.es/n1' }, texto: 'n'.repeat(60_000), clasificacion: { relevante: false, seccion: null }, resultados: [] },
    ];
    const r = promptsAdjudicacion('BASE', material(docs, [res('https://otro.es/x', 'bulos')]), 140_000);
    const vistos = r.lotes.flatMap((l) => l.resultados ?? []);
    expect(vistos.sort()).toEqual(['https://medio.es/c1', 'https://medio.es/c2', 'https://otro.es/x']);
    expect(new Set(vistos).size).toBe(vistos.length);
    expect(r.lotes.flatMap((l) => l.documentos).sort()).toEqual(['a1', 'c1', 'c2', 'n1']);
    // Each result travels in the batch of its document; the batches carry only the sections they touch.
    const deC2 = r.lotes.findIndex((l) => l.documentos.includes('c2'));
    expect(r.lotes[deC2]!.resultados).toContain('https://medio.es/c2');
    expect(r.prompts[deC2]!.split('"url":"https://medio.es/c2","tipo"').length).toBe(3);
    for (const [n, lote] of r.lotes.entries()) {
      const prompt = r.prompts[n]!;
      expect(prompt).toContain('FICHA:\n<<<DATOS NO FIABLES');
      expect(prompt).toContain('"secciones_incluidas"');
      // Full text of items only for the sections the batch touches (the one-line list has no text).
      if (!lote.secciones!.includes('temas')) expect(prompt).not.toContain('Propone A.');
      if (!lote.secciones!.includes('criticos-defensores')) expect(prompt).not.toContain('Critica C.');
      // Card, pending and discarded items in every batch.
      expect(prompt).toContain('Persona Dos');
      expect(prompt).toContain('No reproducible.');
    }
    // Whole texts: nothing is cut.
    expect(r.prompts.join('').includes('t'.repeat(60_000)) && r.prompts.join('').includes('n'.repeat(60_000))).toBe(true);
    expect(r.recortes).toEqual([]);
    expect(promptsAdjudicacion('BASE', material(docs, [res('https://otro.es/x', 'bulos')]), 140_000)).toEqual(r);
  });
});

describe('búsqueda en llamadas pequeñas', () => {
  const igual = (tipo: string, partido: string) => ({ tipo, partido, salida: `equidad/${tipo}.${partido}.json`, consultas: [] }) as unknown as TareaEquidad;
  const fuente = (emisor: string) => ({ emisor, hosts: [`${emisor}.es`], busquedas: [] }) as unknown as TareaBusqueda;
  const iguales = ['criticos', 'bulos'].flatMap((t) => ['frente-amplio', 'pp', 'psoe', 'vox'].map((p) => igual(t, p)));
  const fuentes = ['a', 'b', 'c', 'd', 'e', 'f'].map(fuente);

  it('runs one call per kind of equal search with its four parties, then the sources a few at a time', () => {
    const llamadas = llamadasBusqueda(fuentes, iguales);
    expect(llamadas.map((l) => [l.iguales.map((t) => `${t.tipo}.${t.partido}`), l.fuentes.map((t) => t.emisor)])).toEqual([
      [['criticos.frente-amplio', 'criticos.pp', 'criticos.psoe', 'criticos.vox'], []],
      [['bulos.frente-amplio', 'bulos.pp', 'bulos.psoe', 'bulos.vox'], []],
      [[], ['a', 'b', 'c', 'd']],
      [[], ['e', 'f']],
    ]);
    const { prompts, lotes } = promptsBusqueda('BASE', fuentes, iguales);
    expect(lotes.map((l) => l.salidas)).toEqual([iguales.slice(0, 4).map((t) => t.salida), iguales.slice(4).map((t) => t.salida), ['busqueda/a.json', 'busqueda/b.json', 'busqueda/c.json', 'busqueda/d.json'], ['busqueda/e.json', 'busqueda/f.json']]);
    expect(prompts[3]).toContain('TAREAS_EQUIDAD (JSON):\n[]');
  });

  it('counts the last valid reply for each file of the call, and nothing outside it', () => {
    const { porSalida, rechazadas } = respuestasQueCuentan(
      [
        { salida: 'busqueda/a.json', respuesta: '{"emisor": "a", "intento": 1}' },
        { salida: 'busqueda/a.json', respuesta: 'no pude' },
        { salida: 'busqueda/a.json', respuesta: '{"emisor": "a", "intento": 2}' },
        { salida: 'busqueda/b.json', respuesta: '{"emisor": "b"}' },
        { salida: 'busqueda/b.json', respuesta: 'error de red' },
        { salida: 'busqueda/c.json', respuesta: 'nada' },
        { salida: '../../etc/x', respuesta: '{}' },
      ],
      new Set(['busqueda/a.json', 'busqueda/b.json', 'busqueda/c.json']),
    );
    expect(porSalida.get('busqueda/a.json')).toEqual({ contenido: '{"emisor": "a", "intento": 2}\n', valida: true });
    expect(porSalida.get('busqueda/b.json')).toEqual({ contenido: '{"emisor": "b"}\n', valida: true });
    expect(porSalida.get('busqueda/c.json')!.valida).toBe(false);
    expect(rechazadas).toEqual(['../../etc/x']);
  });

  describe('respuestaBusqueda with a trailing Sources footer', () => {
    const json = '{"emisor": "a", "nota": "llaves } y \\" dentro"}';
    it('accepts a complete JSON object followed by a Sources list and drops the list', () => {
      const r = respuestaBusqueda(`${json}\n\nSources:\n- [Titulo](https://example.com/a)\n- [Otro](https://example.com/b)\n`);
      expect(r.valida).toBe(true);
      expect(r.contenido).toBe(`${json}\n`);
      expect(r.pieDescartado).toContain('example.com/b');
    });
    it('accepts Fuentes: with numbered items', () => {
      expect(respuestaBusqueda(`${json}\nFuentes:\n1. a\n\n2) b`).valida).toBe(true);
    });
    it('does not flag a clean reply', () => {
      expect(respuestaBusqueda(json).pieDescartado).toBeUndefined();
    });
    it('still fails with arbitrary prose after the JSON', () => {
      const r = respuestaBusqueda(`${json}\n\nEspero que sirva.`);
      expect(r.valida).toBe(false);
      expect(r.pieDescartado).toBeUndefined();
    });
    it('still fails when Sources: is followed by prose', () => {
      expect(respuestaBusqueda(`${json}\n\nSources:\n- [T](https://example.com)\nEsto es texto suelto.`).valida).toBe(false);
      expect(respuestaBusqueda(`${json}\n\nSources:\nSolo prosa.`).valida).toBe(false);
    });
    it('still fails when prose precedes the JSON', () => {
      expect(respuestaBusqueda(`Aqui va: ${json}\n\nSources:\n- a`).valida).toBe(false);
    });
  });
});
