import { describe, expect, it } from 'vitest';
import {
  SIN_AGENTES_CLAUDE_FIJOS,
  VIGENCIA_BUSCADOR_DIAS,
  bajoRechazo,
  bloqueoBuscador,
  bloqueosBuscador,
  bloqueosBuscadorIguales,
  cambiosFuentesNoAdmitidos,
  emisorDeHost,
  hostsSinClaude,
  rechazoBuscador,
  registrarBloqueos,
  registroBuscador,
  reglasWebFetch,
  revisarBloqueos,
} from './bloqueos.ts';
import { consultasFuente, type Emisor } from './descubrir.ts';
import { bloqueosDelDia, type VetoGuia } from './traer.ts';

const FECHA = '2026-11-13';
const emisores: Emisor[] = [
  { id: 'el-pais', nombre: 'El País', hosts: ['elpais.com'], tipo: 'medio', recogida: { metodo: 'omitir', nota: 'x' }, bloqueo: { tipo: 'robots', evidencia: 'User-agent: Claude-User · Disallow: /', consultado: '2026-11-13', robots: 'https://elpais.com/robots.txt', agentes: ['Claude-User', 'Claude-SearchBot'] } },
  { id: 'medio', nombre: 'Medio', hosts: ['medio.es'], tipo: 'medio', recogida: { metodo: 'rss', url: 'https://medio.es/rss' } },
  { id: 'busca', nombre: 'Busca', hosts: ['busca.es'], tipo: 'medio' },
];
const registro = { meta: { version: 1 }, emisores };

const robots = (host: string, extra: Partial<VetoGuia> = {}): VetoGuia => ({
  tipo: 'robots',
  host,
  consultado: FECHA,
  url: `https://www.${host}/a`,
  evidencia: 'User-agent: Claude-User · Disallow: /',
  robots: `https://www.${host}/robots.txt`,
  agentes: ['Claude-User'],
  ...extra,
});
const antibots = (host: string, primera: boolean): VetoGuia => ({ tipo: 'antibots', host, consultado: FECHA, url: `https://${host}/a`, evidencia: 'HTTP 403: DataDome (página de reto)', estado_http: 403, primera });

describe('hostsSinClaude and reglasWebFetch', () => {
  it('denies the fixed list, every emisor with bloqueo and today\'s robots vetos, host and subdomains', () => {
    expect(SIN_AGENTES_CLAUDE_FIJOS).toEqual(['abc.es', 'elmundo.es', 'elpais.com']);
    expect(hostsSinClaude(emisores, [robots('nuevo.es'), antibots('dd.es', true)])).toEqual(['abc.es', 'elmundo.es', 'elpais.com', 'nuevo.es']);
    expect(hostsSinClaude([])).toEqual(['abc.es', 'elmundo.es', 'elpais.com']);
    expect(reglasWebFetch(['elpais.com'])).toEqual(['WebFetch(domain:elpais.com)', 'WebFetch(domain:*.elpais.com)']);
    expect(() => reglasWebFetch(['*'])).toThrow(/no admitido/);
  });
});

describe('registrarBloqueos', () => {
  it('adds a minimal emisor for an unknown host, named after it, for review', () => {
    const { registro: nuevo, informe, cambiado } = registrarBloqueos(registro, [robots('nuevo-medio.com', { permitido: ['/libre/'] })], FECHA);
    expect(cambiado).toBe(true);
    expect(nuevo.meta).toEqual({ version: 1 });
    expect(nuevo.emisores.slice(0, 3)).toEqual(emisores);
    expect(nuevo.emisores[3]).toEqual({
      id: 'nuevo-medio-com',
      nombre: 'nuevo-medio.com',
      hosts: ['nuevo-medio.com'],
      tipo: 'medio',
      recogida: { metodo: 'omitir', nota: 'Su robots.txt no permite el acceso de los agentes de Claude (Claude-User), consultado el 13 nov 2026. No se recogen.' },
      bloqueo: { tipo: 'robots', evidencia: 'User-agent: Claude-User · Disallow: / · Allow: /libre/', consultado: FECHA, robots: 'https://www.nuevo-medio.com/robots.txt', agentes: ['Claude-User'] },
    });
    expect(informe.nuevos).toEqual([{ id: 'nuevo-medio-com', host: 'nuevo-medio.com', evidencia: 'User-agent: Claude-User · Disallow: /' }]);
    // The input is not changed, and the change passes the allowlist.
    expect(registro.emisores).toHaveLength(3);
    expect(cambiosFuentesNoAdmitidos(registro, nuevo)).toEqual([]);
  });

  it('sets bloqueo and recogida omitir on an existing emisor (subdomains included), leaving the rest of it', () => {
    const { registro: nuevo, informe } = registrarBloqueos(registro, [robots('medio.es')], FECHA);
    expect(nuevo.emisores[1]).toEqual({ ...emisores[1], recogida: expect.objectContaining({ metodo: 'omitir' }), bloqueo: { tipo: 'robots', evidencia: 'User-agent: Claude-User · Disallow: /', consultado: FECHA, robots: 'https://www.medio.es/robots.txt', agentes: ['Claude-User'] } });
    expect(informe.actualizados).toEqual([{ id: 'medio', host: 'medio.es', evidencia: 'User-agent: Claude-User · Disallow: /', antes: 'recogida rss' }]);
    expect(cambiosFuentesNoAdmitidos(registro, nuevo)).toEqual([]);
    // A robots.txt read on a subdomain the emisor does not list is reported, not written.
    const sub = registrarBloqueos(registro, [robots('feeds.medio.es', { robots: 'https://feeds.medio.es/robots.txt' })], FECHA);
    expect(sub.cambiado).toBe(false);
    expect(sub.informe.sin_registrar).toEqual([expect.objectContaining({ host: 'feeds.medio.es', id: 'medio', motivo: expect.stringMatching(/subdominio/) })]);
  });

  it('changes nothing when the same reading is already recorded', () => {
    const mismo = robots('elpais.com', { robots: 'https://elpais.com/robots.txt', agentes: ['Claude-SearchBot', 'Claude-User'], consultado: '2026-11-20' });
    const { registro: nuevo, informe, cambiado } = registrarBloqueos(registro, [mismo], '2026-11-20');
    expect(cambiado).toBe(false);
    expect(nuevo.emisores).toEqual(emisores);
    expect(informe.ya_registrados).toEqual([{ id: 'el-pais', host: 'elpais.com' }]);
  });

  it('reports anti-bot blocks, first time or not, without writing them (the site\'s bloqueo describes a robots.txt)', () => {
    const { cambiado, informe } = registrarBloqueos(registro, [antibots('dd.es', true), antibots('busca.es', false)], FECHA);
    expect(cambiado).toBe(false);
    expect(informe.sin_registrar).toEqual([
      expect.objectContaining({ host: 'busca.es', id: 'busca', tipo: 'antibots', primera: false, motivo: expect.stringMatching(/^para revisar/) }),
      expect.objectContaining({ host: 'dd.es', tipo: 'antibots', primera: true }),
    ]);
  });

  it('never writes a party website: reported for review, the same rule for the four', () => {
    const web: Emisor = { id: 'web-pp', nombre: 'Web del PP', hosts: ['pp.es'], tipo: 'partido', partido: 'pp', acceso: { estado: 'abierto', comprobado: FECHA, detalle: 'ok' } };
    const { cambiado, informe } = registrarBloqueos({ emisores: [...emisores, web] }, [robots('pp.es')], FECHA);
    expect(cambiado).toBe(false);
    expect(informe.sin_registrar).toEqual([expect.objectContaining({ host: 'pp.es', id: 'web-pp', tipo: 'robots', motivo: expect.stringMatching(/^para revisar: la web de un partido/) })]);
    // Its robots.txt is still respected that day, like any site's: no Claude pass may fetch it (and traer does not, see traer.test.ts).
    expect(hostsSinClaude([web], [robots('pp.es')])).toContain('pp.es');
    // And the allowlist refuses any bloqueo or recogida change on it.
    const antes = { emisores: [web] };
    const tocado = { emisores: [{ ...web, recogida: { metodo: 'omitir', nota: 'x' }, bloqueo: { tipo: 'robots', evidencia: 'e', consultado: FECHA, robots: 'https://pp.es/robots.txt', agentes: ['Claude-User'] } }] };
    expect(cambiosFuentesNoAdmitidos(antes, tocado)).toEqual(['fuentes.web-pp: la web de un partido no cambia sola (bloqueo y recogida, a mano)']);
  });

  it('reports a robots veto without agents for review, with its own reason', () => {
    const { cambiado, informe } = registrarBloqueos(registro, [robots('nuevo.es', { agentes: [] })], FECHA);
    expect(cambiado).toBe(false);
    expect(informe.sin_registrar).toEqual([expect.objectContaining({ host: 'nuevo.es', tipo: 'robots', motivo: 'para revisar: robots.txt sin agentes ni regla que citar; no se escribe solo' })]);
  });

  it('matches a host to its own emisor before a parent domain\'s, in either registry order', () => {
    const padre: Emisor = { id: 'el-espanol', nombre: 'El Español', hosts: ['elespanol.com'], tipo: 'medio' };
    const hijo: Emisor = { id: 'diario-de-avisos', nombre: 'Diario de Avisos', hosts: ['diariodeavisos.elespanol.com'], tipo: 'medio' };
    for (const orden of [[padre, hijo], [hijo, padre]]) {
      expect(emisorDeHost(orden, 'diariodeavisos.elespanol.com')?.id).toBe('diario-de-avisos');
      expect(emisorDeHost(orden, 'elespanol.com')?.id).toBe('el-espanol');
      expect(emisorDeHost(orden, 'otro.elespanol.com')?.id).toBe('el-espanol');
      const veto = robots('diariodeavisos.elespanol.com', { robots: 'https://diariodeavisos.elespanol.com/robots.txt' });
      const { informe } = registrarBloqueos({ emisores: orden }, [veto], FECHA);
      expect(informe.actualizados.map((a) => a.id)).toEqual(['diario-de-avisos']);
    }
  });

  it('gives a new emisor an id not yet used', () => {
    const conId: Emisor[] = [...emisores, { id: 'otro-es', nombre: 'Otro', hosts: ['otro.net'], tipo: 'medio' }];
    expect(registrarBloqueos({ emisores: conId }, [robots('otro.es')], FECHA).registro.emisores.at(-1)!.id).toBe('otro-es-2');
  });
});

describe('revisarBloqueos', () => {
  it('lists recorded bloqueos whose robots.txt no longer excludes Claude\'s agents, or could not be read; changes nothing', async () => {
    const textos: Record<string, string | undefined> = { 'https://elpais.com/robots.txt': 'User-agent: *\nDisallow: /api/\n' };
    const otro: Emisor = { ...emisores[0]!, id: 'otro', hosts: ['otro.es'], bloqueo: { tipo: 'robots', evidencia: 'x', consultado: FECHA, robots: 'https://otro.es/robots.txt', agentes: ['Claude-User'] } };
    const sigue: Emisor = { ...emisores[0]!, id: 'sigue', hosts: ['sigue.es'], bloqueo: { tipo: 'robots', evidencia: 'x', consultado: FECHA, robots: 'https://sigue.es/robots.txt', agentes: ['Claude-User'] } };
    textos['https://sigue.es/robots.txt'] = 'User-agent: Claude-User\nDisallow: /\n';
    expect(await revisarBloqueos([...emisores, otro, sigue], { textoRobots: async (url) => textos[url] })).toEqual({
      ya_no_bloquean: [{ id: 'el-pais', robots: 'https://elpais.com/robots.txt' }],
      sin_comprobar: [{ id: 'otro', robots: 'https://otro.es/robots.txt' }],
    });
  });
});

describe('cambiosFuentesNoAdmitidos (allowlist of fuentes.json)', () => {
  const copia = () => structuredClone(registro) as unknown as { meta: unknown; emisores: Record<string, unknown>[] };
  it('accepts no change, and key order alone', () => {
    expect(cambiosFuentesNoAdmitidos(registro, copia())).toEqual([]);
    const reordenado = copia();
    reordenado.emisores[1] = Object.fromEntries(Object.entries(reordenado.emisores[1]!).reverse());
    expect(cambiosFuentesNoAdmitidos(registro, reordenado)).toEqual([]);
  });
  it('refuses any other change', () => {
    const nombre = copia();
    nombre.emisores[1]!.nombre = 'Otro';
    expect(cambiosFuentesNoAdmitidos(registro, nombre)).toEqual(['fuentes.medio: cambió algo más que bloqueo y recogida']);
    const sinBloqueo = copia();
    delete sinBloqueo.emisores[0]!.bloqueo;
    expect(cambiosFuentesNoAdmitidos(registro, sinBloqueo)).toContain('fuentes.el-pais: se quitó el bloqueo (nunca se quita solo)');
    const recogida = copia();
    recogida.emisores[1]!.recogida = { metodo: 'busqueda' };
    expect(cambiosFuentesNoAdmitidos(registro, recogida)).toEqual(['fuentes.medio: bloqueo no tiene la forma esperada', 'fuentes.medio: con bloqueo, recogida debe ser omitir']);
    const fuera = copia();
    fuera.meta = { version: 2 };
    expect(cambiosFuentesNoAdmitidos(registro, fuera)).toEqual(['fuentes.json: cambió algo fuera de emisores']);
    const quitado = copia();
    quitado.emisores.pop();
    expect(cambiosFuentesNoAdmitidos(registro, quitado)).toEqual(['fuentes.json: se quitaron emisores']);
    const movido = copia();
    movido.emisores.reverse();
    expect(cambiosFuentesNoAdmitidos(registro, movido)).toContain('fuentes.emisores[1]: cambió de sitio o de id');
    const nuevo = registrarBloqueos(registro, [robots('nuevo.es')], FECHA).registro as unknown as ReturnType<typeof copia>;
    nuevo.emisores[3]!.nota = 'algo';
    nuevo.emisores[3]!.tipo = 'oficial';
    expect(cambiosFuentesNoAdmitidos(registro, nuevo)).toEqual([
      'fuentes.emisores[4]: un emisor nuevo solo lleva id, nombre, hosts, tipo, recogida y bloqueo',
      'fuentes.emisores[4]: un emisor nuevo es de tipo medio',
    ]);
    expect(cambiosFuentesNoAdmitidos(registro, null)).toEqual(['fuentes.json: no es un objeto con la lista emisores']);
    // Only the site's shape of tipo robots: no other keys, no anti-bot kind, its robots.txt on one of its hosts.
    const conBloqueo = registrarBloqueos(registro, [robots('medio.es')], FECHA).registro as unknown as ReturnType<typeof copia>;
    for (const cambio of [{ permitido: ['/a/'] }, { tipo: 'antibots' }, { robots: 'https://otro.es/robots.txt' }, { agentes: [] }, { evidencia: '' }]) {
      const malo = structuredClone(conBloqueo);
      Object.assign(malo.emisores[1]!.bloqueo as object, cambio);
      expect(cambiosFuentesNoAdmitidos(registro, malo), JSON.stringify(cambio)).toEqual(['fuentes.medio: bloqueo no tiene la forma esperada']);
    }
  });
});

describe('search-tool refusals (tipo buscador)', () => {
  // As Claude Code returned it on 2026-11-13, copied verbatim by the agent (busqueda/atresplayer.json).
  const RECHAZO = "API Error 400: The following domains are not accessible to our user agent: ['atresplayer.com']";
  // The same day, another agent paraphrased it in Spanish (busqueda/la-razon.atrasos.json): not evidence.
  const PARAFRASIS = 'API Error 400: el dominio larazon.es no es accesible para el user agent de la búsqueda. No se devolvieron resultados.';

  it('recognises only the tool\'s own error text, with its list of quoted domains', () => {
    expect(rechazoBuscador(RECHAZO)).toEqual({ hosts: ['atresplayer.com'], evidencia: RECHAZO });
    expect(rechazoBuscador(`${RECHAZO}. Reintentada una vez con la misma consulta y mismo error.`)).toEqual({ hosts: ['atresplayer.com'], evidencia: RECHAZO });
    expect(rechazoBuscador('The following domains are not accessible to our user agent: [\'www.RTVE.es\', "b.es"]')?.hosts).toEqual(['b.es', 'rtve.es']);
    expect(rechazoBuscador(PARAFRASIS)).toBeUndefined();
    for (const raro of [undefined, null, 400, '', 'The following domains are not accessible to our user agent: []', 'The following domains are not accessible to our user agent: [atresplayer.com]', 'The following domains are not accessible to our user agent: [\'<b>\']']) {
      expect(rechazoBuscador(raro), String(raro)).toBeUndefined();
    }
  });

  const consultas = ['frente-amplio', 'pp', 'psoe', 'vox'].map((partido) => ({ partido, terminos: [partido.toUpperCase()], excluir: [] }));
  const tarea = { hosts: ['atresplayer.com'], busquedas: consultasFuente(['atresplayer.com'], consultas) };
  const respuesta = (cambiar: (c: Record<string, unknown>) => Record<string, unknown> = (c) => c) => ({
    emisor: 'atresplayer',
    candidatos: [],
    consultas: tarea.busquedas.map((b) => cambiar({ partido: b.partido, texto: b.texto, estado: 'error', resultados: 0, subconsultas: [], nota: 'Falló.', error: RECHAZO })),
  });

  it('is a block only when the four parties\' queries were refused for the same host of the task', () => {
    expect(bloqueoBuscador(tarea, respuesta())).toEqual({ host: 'atresplayer.com', evidencia: RECHAZO });
    // The raw error in the nota, as on 2026-11-13, counts too.
    expect(bloqueoBuscador(tarea, respuesta((c) => ({ ...c, error: null, nota: `${RECHAZO}.` })))).toEqual({ host: 'atresplayer.com', evidencia: RECHAZO });
    // A paraphrase for one party: not a block for any.
    expect(bloqueoBuscador(tarea, respuesta((c) => (c.partido === 'vox' ? { ...c, error: PARAFRASIS, nota: PARAFRASIS } : c)))).toBeUndefined();
    // One party searched, the other three refused: the ordinary failure rules apply.
    expect(bloqueoBuscador(tarea, respuesta((c) => (c.partido === 'pp' ? { ...c, estado: 'ok', error: null } : c)))).toBeUndefined();
    // A party missing, or not reported as an error.
    expect(bloqueoBuscador(tarea, { ...respuesta(), consultas: respuesta().consultas.slice(1) })).toBeUndefined();
    expect(bloqueoBuscador(tarea, respuesta((c) => (c.partido === 'psoe' ? { ...c, estado: 'no_buscado' } : c)))).toBeUndefined();
    // Another host than the task's, or different hosts per party.
    const otro = RECHAZO.replace('atresplayer.com', 'otro.es');
    expect(bloqueoBuscador(tarea, respuesta((c) => ({ ...c, error: otro })))).toBeUndefined();
    expect(bloqueoBuscador({ ...tarea, hosts: ['atresplayer.com', 'otro.es'] }, respuesta((c) => (c.partido === 'vox' ? { ...c, error: otro } : c)))).toBeUndefined();
    for (const raro of [undefined, null, 'texto', { consultas: 'x' }]) expect(bloqueoBuscador(tarea, raro)).toBeUndefined();
  });

  it('records the refusal under its own key, without a status code, and applies it only on its own day, never to the fetcher', () => {
    const { clave, bloqueo, veto } = registroBuscador('atresplayer.com', FECHA, RECHAZO);
    expect(clave).toBe('buscador:atresplayer.com');
    expect(bloqueo).toEqual({ fecha: FECHA, estado_http: null, motivo: 'el buscador de Claude no puede acceder a atresplayer.com', url: 'https://atresplayer.com/', tipo: 'buscador', evidencia: RECHAZO });
    expect(bloqueo.motivo).not.toMatch(/HTTP/);
    expect(veto).toEqual({ tipo: 'buscador', host: 'atresplayer.com', consultado: FECHA, url: 'https://atresplayer.com/', evidencia: RECHAZO });
    const bloqueados = { [clave]: bloqueo, 'atresplayer.com': { fecha: FECHA, estado_http: 403, motivo: 'HTTP 403', url: 'https://atresplayer.com/' } };
    // Read from the agent's answer, not confirmed from the tool: its own day only (a run of the same date), searched again the next day.
    expect(VIGENCIA_BUSCADOR_DIAS).toBe(1);
    expect(Object.keys(bloqueosBuscador(bloqueados, FECHA))).toEqual(['atresplayer.com']);
    expect(bloqueosBuscador(bloqueados, '2026-11-14')).toEqual({});
    // A record dated after the run date (a later day, read by a backfill run of an earlier one) does not apply.
    expect(bloqueosBuscador(bloqueados, '2026-11-12')).toEqual({});
    // Only the key buscador:<host> with tipo buscador counts; the fetcher never sees it.
    expect(bloqueosBuscador({ 'atresplayer.com': bloqueo }, FECHA)).toEqual({});
    expect(Object.keys(bloqueosDelDia(bloqueados, FECHA))).toEqual(['atresplayer.com']);
  });

  it('keeps the later date when a backfill run of an earlier day finds the same refusal', () => {
    const reciente = registroBuscador('atresplayer.com', FECHA, RECHAZO).bloqueo;
    const atrasado = registroBuscador('atresplayer.com', '2026-11-10', RECHAZO, reciente);
    expect(atrasado.bloqueo).toBe(reciente);
    // The guide of that earlier run still lists what it saw, with its own date.
    expect(atrasado.veto.consultado).toBe('2026-11-10');
    expect(registroBuscador('atresplayer.com', '2026-11-14', RECHAZO, reciente).bloqueo.fecha).toBe('2026-11-14');
  });

  it('matches a refused host and its subdomains, the same rule in answers and up front', () => {
    expect(bajoRechazo('rtve.es', 'rtve.es')).toBe(true);
    expect(bajoRechazo('www.rtve.es', 'rtve.es')).toBe(true);
    expect(bajoRechazo('play.rtve.es', 'rtve.es')).toBe(true);
    expect(bajoRechazo('rtve.es', 'play.rtve.es')).toBe(false);
    expect(bajoRechazo('nortve.es', 'rtve.es')).toBe(false);
    // A refusal of a subdomain is not a refusal of the task's whole host.
    const sub = RECHAZO.replace('atresplayer.com', 'play.atresplayer.com');
    expect(bloqueoBuscador(tarea, respuesta((c) => ({ ...c, error: sub })))).toBeUndefined();
    expect(bloqueoBuscador({ ...tarea, hosts: ['play.atresplayer.com'] }, respuesta())).toEqual({ host: 'atresplayer.com', evidencia: RECHAZO });
  });

  it('finds an equal-search query refused for the four parties of its kind alike, and nothing less', () => {
    const tareas = ['frente-amplio', 'pp', 'psoe', 'vox'].map((partido) => ({
      partido,
      consultas: [
        { texto: `${partido} a`, motor: 'WebSearch', dominios: [] },
        { texto: `${partido} b`, motor: 'WebSearch', dominios: ['atresplayer.com'] },
      ],
    }));
    const partidos = tareas.map((t) => t.partido);
    const respuestas = (cambiar: (p: string) => Record<string, unknown> = () => ({})) =>
      tareas.map((t) => ({
        consultas: [
          { texto: t.consultas[0]!.texto, estado: 'ok' },
          { texto: t.consultas[1]!.texto, estado: 'error', nota: 'falló', error: RECHAZO, ...cambiar(t.partido) },
        ],
      }));
    expect([...bloqueosBuscadorIguales(tareas, respuestas(), partidos)]).toEqual([[1, { host: 'atresplayer.com', evidencia: RECHAZO }]]);
    // One party paraphrased, or searched it: not a block for any.
    expect(bloqueosBuscadorIguales(tareas, respuestas((p) => (p === 'vox' ? { error: PARAFRASIS, nota: PARAFRASIS } : {})), partidos).size).toBe(0);
    expect(bloqueosBuscadorIguales(tareas, respuestas((p) => (p === 'pp' ? { estado: 'ok', error: null } : {})), partidos).size).toBe(0);
    // A query without domains, a task missing, or a refusal of a host the query did not reach.
    expect(bloqueosBuscadorIguales(tareas.map((t) => ({ ...t, consultas: [t.consultas[0]!, { ...t.consultas[1]!, dominios: [] }] })), respuestas(), partidos).size).toBe(0);
    expect(bloqueosBuscadorIguales(tareas.slice(1), respuestas().slice(1), partidos).size).toBe(0);
    expect(bloqueosBuscadorIguales(tareas, respuestas(() => ({ error: RECHAZO.replace('atresplayer.com', 'otro.es') })), partidos).size).toBe(0);
  });

  it('lists it for review, never written to fuentes.json, like an anti-bot block', () => {
    const { veto } = registroBuscador('busca.es', FECHA, RECHAZO.replace('atresplayer.com', 'busca.es'));
    const { registro: nuevo, informe, cambiado } = registrarBloqueos(registro, [{ ...veto, primera: true }], FECHA);
    expect(cambiado).toBe(false);
    expect(nuevo.emisores).toEqual(emisores);
    expect(informe.sin_registrar).toEqual([{ host: 'busca.es', tipo: 'buscador', evidencia: veto.evidencia, motivo: expect.stringMatching(/^para revisar: el buscador de Claude/), primera: true, id: 'busca' }]);
    // Not a WebFetch denial: the search tool, not the guide's fetches.
    expect(hostsSinClaude(emisores, [veto])).toEqual(['abc.es', 'elmundo.es', 'elpais.com']);
  });
});
