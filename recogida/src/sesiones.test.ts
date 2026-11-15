/**
 * The live Claude sessions of diario.sh (SECO=0), run against a stand-in `claude`: claude_pasada and
 * sesiones_a_la_vez, taken from the script itself (its function definitions), with only `glue` replaced.
 * The stand-in logs when each call starts and ends, sleeps as its prompt says, and fails when told to.
 * Also the scheduler of bin/paralelo.sh and the cleanup on a signal.
 */
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const BIN = join(import.meta.dirname, '..', 'bin');
const BASH = existsSync('/bin/bash') ? '/bin/bash' : 'bash';
const DIARIO = readFileSync(join(BIN, 'diario.sh'), 'utf8');
const carpetas: string[] = [];
afterAll(() => {
  for (const c of carpetas) {
    spawnSync('chmod', ['-R', 'u+w', c]);
    rmSync(c, { recursive: true, force: true });
  }
});

/** The definition of one function of diario.sh: `name() { … }` on one line, or up to the first line that is `}`. */
function funcion(nombre: string): string {
  const lineas = DIARIO.split('\n');
  const inicio = lineas.findIndex((l) => l.startsWith(`${nombre}() {`));
  if (inicio === -1) throw new Error(`diario.sh no define ${nombre}`);
  if (lineas[inicio]!.trimEnd().endsWith('}')) return lineas[inicio]!;
  const fin = lineas.findIndex((l, i) => i > inicio && l === '}');
  return lineas.slice(inicio, fin + 1).join('\n');
}
const FUNCIONES = [
  'con_limite', 'real', 'dentro', 'comprobar_separadas', 'rutas_sesion', 'sha256_lote', 'huellas_cache', 'huellas_ejecucion', 'huellas_protegidas', 'sellar', 'verificar_sello', 'sello_roto', 'opciones_sesion',
  'dir_sesion', 'preparar_conf', 'borrar_conf', 'auditar_conf', 'herramientas_pasada', 'modelo_pasada', 'carpetas_pasada', 'prompts_pasada',
  'sesion_preparar', 'cargar_sesion', 'llamada_claude', 'ensayo_llamada', 'sesion_llamadas', 'trabajos_perdidos', 'una_llamada', 'sesion_cerrar', 'soltar_sesion',
  'claude_pasada', 'sesiones_a_la_vez', 'llamadas_aparte', 'limpiar', 'parar', 'apartar_adjudicacion', 'sesion_juicio', 'paso_adjudicacion',
];

const CLAUDE_FALSO = `#!/bin/bash
entrada="$(cat)"
n="$(printf '%s' "$entrada" | sed -n 's/^PROMPT=//p')"
echo "inicio $n" >>"$EVENTOS"
# TOCAR: a cache document the call changes (what the seal must catch); ESPERA_FIJA: every call this long.
[ -z "\${TOCAR:-}" ] || echo cambiado >>"$TOCAR"
sleep "\${ESPERA_FIJA:-$(printf '%s' "$entrada" | sed -n 's/^ESPERA=//p')}"
echo "fin $n" >>"$EVENTOS"
case "$entrada" in *FALLA*) exit 7 ;; esac
printf '{"type":"result","is_error":false,"total_cost_usd":0.5,"structured_output":{"prompt":"%s"}}\\n' "$n"
`;

/** A run folder, cache, config and $PRIV like diario.sh's, the functions, a stub `glue`, then `escena`. */
function sesiones(escena: string, entorno: Record<string, string> = {}) {
  const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'n29-sesiones-')));
  carpetas.push(raiz);
  for (const d of ['cache/docs', 'buzon', 'wt', 't', 'ej/lotes', 'ej/claude', 'tmp', 'priv', 'bin']) mkdirSync(join(raiz, d), { recursive: true });
  writeFileSync(join(raiz, 'bin', 'claude'), CLAUDE_FALSO);
  chmodSync(join(raiz, 'bin', 'claude'), 0o755);
  writeFileSync(join(raiz, 'cache', 'docs', 'doc.txt'), 'documento\n');
  for (const lote of ['01', '02', '03']) writeFileSync(join(raiz, 'ej', 'lotes', `clasificar-${lote}.rutas.txt`), `./clasificacion/${lote}.json\n`);
  const guion = `
set -euo pipefail
R="${raiz}"
N29_CACHE="$R/cache"; N29_BUZON="$R/buzon"; N29_WORKTREES="$R/wt"; T="$R/t"; EJ="$R/ej"; PRIV="$R/priv"; TMPDIR="$R/tmp"
SECO=0; LIMITE_CLAUDE=600; PARALELO="\${PARALELO:-4}"; N29_CLAUDE="$R/bin/claude"; N29_PRESUPUESTO_USD=1; PARTIDOS="frente-amplio pp psoe vox"; FIJOS=/x
CONF=""; BLOQUEO="$R/bloqueo"; mkdir -p "$BLOQUEO"
export EVENTOS="$R/eventos"; : >"$EVENTOS"
barrer_tmp() { :; }
# glue: the configuration of a session (NPROMPTS prompts; prompt FALLA fails), and the answers written by the script
# (a party's adjudication is complete once written; SIN_RESPUESTA's first answer is not written).
glue() {
  local paso="$1" dir k
  shift
  case "$paso" in
    claude)
      dir="$2"
      printf '{}' >"$dir/settings.json"; printf '{}' >"$dir/agentes.json"; printf '{}' >"$dir/esquema.json"; printf '[]' >"$dir/lotes.json"
      : >"$dir/herramientas.txt"; echo opus >"$dir/modelo.txt"; : >"$dir/carpetas.txt"; echo 5 >"$dir/busquedas-web.txt"; : >"$dir/saltar.txt"
      for k in $(seq 1 "\${NPROMPTS:-5}"); do
        printf 'PROMPT=%s\\nESPERA=%s\\n%s\\n' "$k" "$(( (NPROMPTS + 1 - k) % 3 ))" "$([ "$k" = "\${FALLA:-0}" ] && echo FALLA || true)" >"$dir/prompt-$k.txt"
      done
      echo "\${NPROMPTS:-5} llamadas" ;;
    juicio-valida) return 0 ;;
    adjudicacion-completa) [ -f "$EJ/adjudicado/$2.json" ] ;;
    juicio-guardar)
      echo "guardar $2" >>"$EVENTOS"
      case "$2" in
        clasificacion) mkdir -p "$EJ/clasificacion" && echo hecho >"$EJ/clasificacion/$4.json" ;;
        adjudicacion)
          if [ "$4" = "\${SIN_RESPUESTA:-}" ] && [ ! -e "$R/sin-respuesta" ]; then : >"$R/sin-respuesta"; else mkdir -p "$EJ/adjudicado" && echo hecho >"$EJ/adjudicado/$4.json"; fi ;;
      esac
      echo "guardadas: $*" ;;
    *) echo "glue $paso $*" ;;
  esac
}
. "${join(BIN, 'paralelo.sh')}"
${FUNCIONES.map(funcion).join('\n')}
# Each seal and each check, in the order they happen.
eval "$(declare -f sellar | sed '1s/^sellar/sellar_real/')"
eval "$(declare -f verificar_sello | sed '1s/^verificar_sello/verificar_real/')"
sellar() { echo "sellar $1" >>"$EVENTOS"; sellar_real "$@"; }
verificar_sello() { echo "verificar $1" >>"$EVENTOS"; verificar_real "$@"; }
# Each group job and its k; with CONTAR_HUELLAS, each hash of the cache.
eval "$(declare -f llamadas_aparte | sed '1s/^llamadas_aparte/aparte_real/')"
llamadas_aparte() { echo "aparte $1 \${2:-1}" >>"$EVENTOS"; aparte_real "$@"; }
eval "$(declare -f huellas_cache | sed '1s/^huellas_cache/huellas_real/')"
huellas_cache() { [ -z "\${CONTAR_HUELLAS:-}" ] || echo "huellas_cache" >>"$EVENTOS"; huellas_real; }
${escena}
`;
  const r = spawnSync(BASH, ['-c', guion], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, NPROMPTS: '5', ...entorno }, timeout: 120_000 });
  const eventos = existsSync(join(raiz, 'eventos')) ? readFileSync(join(raiz, 'eventos'), 'utf8').trim().split('\n').filter(Boolean) : [];
  return { raiz, codigo: r.status, salida: r.stdout, error: r.stderr, eventos };
}

/** The most calls in flight at once, from the stand-in's start and end lines. */
const maximo = (eventos: string[]) => {
  let vivos = 0;
  let max = 0;
  for (const e of eventos) {
    if (e.startsWith('inicio')) max = Math.max(max, ++vivos);
    if (e.startsWith('fin')) vivos -= 1;
  }
  return max;
};
/** Configuration folders left in TMPDIR (29n-claude.*). */
const sobrantes = (raiz: string) => readdirSync(join(raiz, 'tmp')).filter((f) => f.startsWith('29n-claude.'));
/** The log without the seconds left, which depend on the clock. */
const sinReloj = (log: string) => log.replace(/quedan \d+ s/g, 'quedan N s');

describe('claude_pasada (live, stand-in claude)', () => {
  const PASADA = 'claude_pasada adjudicacion-pp && echo "RC=0" || echo "RC=$?"';

  it('runs at most PARALELO calls at a time, logs and costs in call order, and leaves no configuration behind', () => {
    const dos = sesiones(PASADA, { PARALELO: '2' });
    expect(dos.salida, dos.error).toContain('RC=0');
    expect(maximo(dos.eventos)).toBe(2);
    // The calls end out of order (prompt 5 is the quickest), the log does not.
    const finales = dos.eventos.filter((e) => e.startsWith('fin'));
    expect(finales).not.toEqual(['fin 1', 'fin 2', 'fin 3', 'fin 4', 'fin 5']);
    expect([...dos.salida.matchAll(/llamada (\d) de 5 \(/g)].map((m) => m[1])).toEqual(['1', '2', '3', '4', '5']);
    expect(readFileSync(join(dos.raiz, 'ej', 'gasto.tsv'), 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t').slice(0, 3).join(' '))).toEqual(
      [1, 2, 3, 4, 5].map((i) => `adjudicacion-pp ${i} 0.5`),
    );
    // Seal before the first call, checked after the last, answers written after the check.
    expect(dos.eventos[0]).toBe('sellar adjudicacion-pp');
    expect(dos.eventos.slice(-2)).toEqual(['verificar adjudicacion-pp', 'guardar adjudicacion']);
    expect(sobrantes(dos.raiz)).toEqual([]);
    // The answers, one per call, in order.
    expect(dos.salida).toContain(`guardadas: --pasada adjudicacion --partido pp --salidas ${[1, 2, 3, 4, 5].map((i) => `${dos.raiz}/priv/adjudicacion-pp.salida-${i}.json`).join(' ')}`);
    // One at a time: the same log, the calls one after another.
    const uno = sesiones(PASADA, { PARALELO: '1' });
    expect(maximo(uno.eventos)).toBe(1);
    expect(sinReloj(uno.salida)).toBe(sinReloj(dos.salida).replaceAll(dos.raiz, uno.raiz));
  }, 120_000);

  it('lets the other calls end when one fails; the failed one only leaves its answer missing', () => {
    const r = sesiones(PASADA, { PARALELO: '3', FALLA: '2' });
    expect(r.salida, r.error).toContain('RC=0');
    expect(r.salida).toContain('llamada 2 de 5 terminó con código 7');
    expect(r.eventos.filter((e) => e.startsWith('fin'))).toHaveLength(5);
    expect(readFileSync(join(r.raiz, 'ej', 'claude', 'adjudicacion-pp.salida-2.json'), 'utf8')).toBe('');
    expect(sobrantes(r.raiz)).toEqual([]);
  }, 120_000);

  it('fails the stage, not the script, when the session cannot be loaded (no salidas, set -u, bash 3.2)', () => {
    const r = sesiones(`cargar_sesion() { return 1; }\n${PASADA}`, { PARALELO: '2' });
    expect(r.salida, r.error).toContain('RC=1');
    expect(r.error).not.toMatch(/unbound variable/);
    expect(r.eventos.filter((e) => e.startsWith('inicio'))).toEqual([]);
    expect(sobrantes(r.raiz)).toEqual([]);
  }, 60_000);
});

describe('sesiones_a_la_vez (live, stand-in claude)', () => {
  const GRUPO = 'sesiones_a_la_vez /x 0 clasificacion-01 clasificacion-02 clasificacion-03 && echo "RC=0" || echo "RC=$?"';

  it('seals every batch before any call and checks every seal before writing any answer', () => {
    const r = sesiones(GRUPO, { PARALELO: '2', NPROMPTS: '1' });
    expect(r.salida, r.error).toContain('RC=0');
    const primera = (prefijo: string) => r.eventos.findIndex((e) => e.startsWith(prefijo));
    const ultima = (prefijo: string) => r.eventos.map((e) => e.startsWith(prefijo)).lastIndexOf(true);
    expect(r.eventos.filter((e) => e.startsWith('sellar'))).toEqual(['sellar clasificacion-01', 'sellar clasificacion-02', 'sellar clasificacion-03']);
    expect(ultima('sellar')).toBeLessThan(primera('inicio'));
    expect(ultima('fin')).toBeLessThan(primera('verificar'));
    expect(ultima('verificar')).toBeLessThan(primera('guardar'));
    // Each batch writes its classification: with any other order, the next batch's seal would break.
    expect(readdirSync(join(r.raiz, 'ej', 'clasificacion')).sort()).toEqual(['01.json', '02.json', '03.json']);
    expect(maximo(r.eventos)).toBe(2);
    // Each batch's log whole, in batch order.
    expect([...r.salida.matchAll(/^== (clasificacion-\d+)$/gm)].map((m) => m[1])).toEqual(['clasificacion-01', 'clasificacion-02', 'clasificacion-03']);
    expect(r.salida.indexOf('== clasificacion-02')).toBeGreaterThan(r.salida.indexOf('guardadas: --pasada clasificacion --lote 01'));
    expect(sobrantes(r.raiz)).toEqual([]);
  }, 120_000);

  it('gives the same log one batch at a time or side by side', () => {
    const uno = sesiones(GRUPO, { PARALELO: '1', NPROMPTS: '1' });
    const tres = sesiones(GRUPO, { PARALELO: '3', NPROMPTS: '1' });
    expect(maximo(tres.eventos)).toBe(3);
    expect(sinReloj(tres.salida).replaceAll(tres.raiz, 'R')).toBe(sinReloj(uno.salida).replaceAll(uno.raiz, 'R'));
  }, 120_000);
});

describe('sesiones_a_la_vez: the shared check after the calls (live, stand-in claude)', () => {
  const GRUPO = 'sesiones_a_la_vez /x 0 clasificacion-01 clasificacion-02 clasificacion-03 && echo "RC=0" || echo "RC=$?"';

  it('hashes the cache once to seal and once more, after every call ended, to check every seal', () => {
    const r = sesiones(GRUPO, { PARALELO: '3', NPROMPTS: '1', CONTAR_HUELLAS: '1' });
    expect(r.salida, r.error).toContain('RC=0');
    const huellas = r.eventos.map((e, i) => (e === 'huellas_cache' ? i : -1)).filter((i) => i >= 0);
    expect(huellas).toHaveLength(2);
    const ultima = (prefijo: string) => r.eventos.map((e) => e.startsWith(prefijo)).lastIndexOf(true);
    expect(huellas[0]).toBeLessThan(r.eventos.indexOf('sellar clasificacion-01'));
    expect(huellas[1]).toBeGreaterThan(ultima('fin'));
    expect(huellas[1]).toBeLessThan(r.eventos.indexOf('verificar clasificacion-01'));
    expect(readdirSync(join(r.raiz, 'priv')).filter((f) => f.startsWith('huellas-cache'))).toEqual([]);
  }, 120_000);

  it('detects a cache document changed during the calls: every seal broken, no answer written', () => {
    const r = sesiones(`export TOCAR="$N29_CACHE/docs/doc.txt"\n${GRUPO}`, { PARALELO: '3', NPROMPTS: '1' });
    expect(r.salida, r.error).toContain('RC=1');
    expect(r.salida).toContain('archivos protegidos cambiados durante la pasada de Claude');
    expect(r.salida).toContain('la sesión clasificacion-01 no escribe respuestas: su sello se rompió');
    expect(r.eventos.filter((e) => e.startsWith('guardar'))).toEqual([]);
    expect(existsSync(join(r.raiz, 'ej', 'clasificacion'))).toBe(false);
    expect(sobrantes(r.raiz)).toEqual([]);
  }, 120_000);

  it('one broken seal in the group: no session of it writes anything, and the run remembers it', () => {
    // Only batch 02's check fails (as if its own files changed): 01 and 03, whose seals hold, write nothing either.
    const r = sesiones(
      `eval "$(declare -f verificar_real | sed '1s/^verificar_real/verificar_bueno/')"
verificar_real() { if [ "$1" = clasificacion-02 ]; then echo "archivos protegidos cambiados durante la pasada de Claude:"; sello_roto; return 1; fi; verificar_bueno "$@"; }
${GRUPO}
[ -e "$PRIV/sello-roto" ] && echo "marca de sello roto"`,
      { PARALELO: '3', NPROMPTS: '1' },
    );
    expect(r.salida, r.error).toContain('RC=1');
    expect(r.salida).toContain('marca de sello roto');
    expect(r.eventos.filter((e) => e.startsWith('verificar'))).toEqual(['verificar clasificacion-01', 'verificar clasificacion-02', 'verificar clasificacion-03']);
    expect(r.eventos.filter((e) => e.startsWith('guardar'))).toEqual([]);
    for (const n of ['01', '02', '03']) expect(r.salida).toContain(`la sesión clasificacion-${n} no escribe respuestas: su sello se rompió`);
    expect(existsSync(join(r.raiz, 'ej', 'clasificacion'))).toBe(false);
    expect(sobrantes(r.raiz)).toEqual([]);
  }, 120_000);

  it('fail-closed: a check that leaves no sello-ok counts as broken, even without any sello-roto', () => {
    // Every check passes, but its marker cannot be written (a folder in its place): nothing is written, the group fails.
    const r = sesiones(`sellar() { echo "sellar $1" >>"$EVENTOS"; sellar_real "$@" && mkdir "$(dir_sesion "$1")/sello-ok"; }
${GRUPO}`, { PARALELO: '3', NPROMPTS: '1' });
    expect(r.salida, r.error).toContain('RC=1');
    expect(r.eventos.filter((e) => e.startsWith('guardar'))).toEqual([]);
  }, 120_000);

  it('a group with nothing pending hashes nothing', () => {
    const r = sesiones(
      `mkdir -p "$EJ/clasificacion"; glue() { case "$1" in clasificacion-completa) return 0 ;; *) return 1 ;; esac; }
sesiones_a_la_vez /x 1 clasificacion-01 clasificacion-02 && echo "RC=0" || echo "RC=$?"`,
      { PARALELO: '3', CONTAR_HUELLAS: '1' },
    );
    expect(r.salida, r.error).toContain('RC=0');
    expect(r.salida).toContain('== clasificacion-01: completo');
    expect(r.eventos).toEqual([]);
  }, 60_000);

  it('a group job starts with an empty pool: stopping it never touches its sibling jobs', () => {
    const r = sesiones(`TRABAJOS=(); MARCAS=()
lanzar "$R/fin-hermano" sleep 5
sesion_preparar adjudicacion-pp >/dev/null
sellar adjudicacion-pp
lanzar "$R/fin-grupo" llamadas_aparte adjudicacion-pp 2
for n in $(seq 1 100); do [ "$(grep -c '^inicio' "$EVENTOS")" -lt 2 ] || break; sleep 0.2; done
# Only the group job is stopped, as matar_trabajos would stop it.
matar_arbol "\${TRABAJOS[1]}"
esperar_trabajos || true
echo "hermano $(cat "$R/fin-hermano" 2>/dev/null || echo sin-marca)"
soltar_sesion adjudicacion-pp`, { NPROMPTS: '4', ESPERA_FIJA: '30' });
    expect(r.salida, r.error).toContain('hermano 0');
    expect(r.eventos.filter((e) => e.startsWith('fin'))).toEqual([]);
  }, 120_000);

  it('refuses to check a seal against the cache hash it was sealed with', () => {
    const r = sesiones(`sesion_preparar clasificacion-01 >/dev/null
huellas_cache >"$PRIV/huellas-cache.txt"
sellar clasificacion-01 "$PRIV/huellas-cache.txt"
verificar_sello clasificacion-01 "$PRIV/huellas-cache.txt" && echo "RC=0" || echo "RC=$?"
soltar_sesion clasificacion-01`);
    expect(r.salida, r.error).toContain('RC=1');
    expect(r.salida).toContain('la huella de la caché del sello no vale para comprobarlo');
  }, 60_000);
});

describe('paso_adjudicacion: the four parties as one sealed group (live, stand-in claude)', () => {
  const PASO = 'paso_adjudicacion && echo "RC=0" || echo "RC=$?"';
  const PARTES = ['frente-amplio', 'pp', 'psoe', 'vox'];
  /** The k each group job got, per party, in launch order. */
  const ks = (eventos: string[]) => eventos.filter((e) => e.startsWith('aparte ')).map((e) => e.split(' ').slice(1).join(' '));

  it('4 parties x 3 calls at PARALELO 4: never more than 4 calls at once, the same k for every party, logs in party order', () => {
    const r = sesiones(PASO, { PARALELO: '4', NPROMPTS: '3' });
    expect(r.salida, r.error).toContain('RC=0');
    expect(maximo(r.eventos)).toBeLessThanOrEqual(4);
    expect(maximo(r.eventos)).toBe(4);
    expect(ks(r.eventos)).toEqual(PARTES.map((p) => `adjudicacion-${p} 1`));
    expect([...r.salida.matchAll(/^== (adjudicacion-[a-z-]+)$/gm)].map((m) => m[1])).toEqual(PARTES.map((p) => `adjudicacion-${p}`));
    expect([...r.salida.matchAll(/guardadas: --pasada adjudicacion --partido ([a-z-]+)/g)].map((m) => m[1])).toEqual(PARTES);
    // Every seal before the first call, every check after the last, before the first answer.
    const ultima = (prefijo: string) => r.eventos.map((e) => e.startsWith(prefijo)).lastIndexOf(true);
    const primera = (prefijo: string) => r.eventos.findIndex((e) => e.startsWith(prefijo));
    expect(ultima('sellar')).toBeLessThan(primera('inicio'));
    expect(ultima('fin')).toBeLessThan(primera('verificar'));
    expect(ultima('verificar')).toBeLessThan(primera('guardar'));
    expect(readdirSync(join(r.raiz, 'ej', 'adjudicado')).sort()).toEqual(PARTES.map((p) => `${p}.json`));
    expect(sobrantes(r.raiz)).toEqual([]);
  }, 120_000);

  it('splits PARALELO evenly: 2 pending parties at 4 get k 2 each, 4 parties at 8 get k 2, never above PARALELO', () => {
    // Two parties already complete (a resumed day): the other two share the 4 calls.
    const dos = sesiones(`mkdir -p "$EJ/adjudicado"; echo hecho >"$EJ/adjudicado/pp.json"; echo hecho >"$EJ/adjudicado/vox.json"\n${PASO}`, { PARALELO: '4', NPROMPTS: '3', ESPERA_FIJA: '1' });
    expect(dos.salida, dos.error).toContain('RC=0');
    expect(ks(dos.eventos)).toEqual(['adjudicacion-frente-amplio 2', 'adjudicacion-psoe 2']);
    expect(maximo(dos.eventos)).toBe(4);
    expect(dos.salida).toContain('== adjudicacion-pp: completo');
    const ocho = sesiones(PASO, { PARALELO: '8', NPROMPTS: '3', ESPERA_FIJA: '1' });
    expect(ocho.salida, ocho.error).toContain('RC=0');
    expect(ks(ocho.eventos)).toEqual(PARTES.map((p) => `adjudicacion-${p} 2`));
    expect(maximo(ocho.eventos)).toBe(8);
    const tres = sesiones(PASO, { PARALELO: '3', NPROMPTS: '2' });
    expect(tres.salida, tres.error).toContain('RC=0');
    expect(ks(tres.eventos)).toEqual(PARTES.map((p) => `adjudicacion-${p} 1`));
    expect(maximo(tres.eventos)).toBeLessThanOrEqual(3);
  }, 120_000);

  it('gives the same log as one party after another, the second round included', () => {
    const uno = sesiones(PASO, { PARALELO: '1', NPROMPTS: '3', SIN_RESPUESTA: 'psoe' });
    const cuatro = sesiones(PASO, { PARALELO: '4', NPROMPTS: '3', SIN_RESPUESTA: 'psoe' });
    expect(uno.salida, uno.error).toContain('RC=0');
    expect(maximo(uno.eventos)).toBe(1);
    expect(ks(uno.eventos)).toEqual([]);
    expect(uno.salida).toContain('== adjudicacion-psoe (reintento)');
    // The second round is a group of one: it gets all PARALELO calls.
    expect(ks(cuatro.eventos)).toEqual([...PARTES.map((p) => `adjudicacion-${p} 1`), 'adjudicacion-psoe 4']);
    expect(sinReloj(cuatro.salida).replaceAll(cuatro.raiz, 'R')).toBe(sinReloj(uno.salida).replaceAll(uno.raiz, 'R'));
  }, 120_000);

  it('a job running its own pool of calls ends them all when stopped, and starts no more', () => {
    const r = sesiones(
      `sesion_preparar adjudicacion-pp >/dev/null
sellar adjudicacion-pp
TRABAJOS=(); MARCAS=()
lanzar "$R/fin-grupo" llamadas_aparte adjudicacion-pp 3
for n in $(seq 1 100); do [ "$(grep -c '^inicio' "$EVENTOS")" -lt 3 ] || break; sleep 0.2; done
matar_trabajos
esperar_trabajos || echo "parado"
sleep 2
echo "quedan $(pgrep -f "$R/bin/claude" | wc -l | tr -d ' ')"
soltar_sesion adjudicacion-pp`,
      { PARALELO: '4', NPROMPTS: '6', ESPERA_FIJA: '30' },
    );
    expect(r.salida, r.error).toContain('parado');
    expect(r.salida).toContain('quedan 0');
    expect(r.eventos.filter((e) => e.startsWith('inicio'))).toHaveLength(3);
    expect(r.eventos.filter((e) => e.startsWith('fin'))).toEqual([]);
  }, 120_000);
});

describe('bin/paralelo.sh: liveness and limits', () => {
  const guion = (cuerpo: string) => spawnSync(BASH, ['-c', `set -euo pipefail\n. "${join(BIN, 'paralelo.sh')}"\n${cuerpo}`], { encoding: 'utf8', timeout: 60_000 });

  it('does not count a pid that is not one of its running jobs (a reused pid), and never waits for it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'n29-pid-'));
    carpetas.push(dir);
    // A live process that is not a job of this shell stands for a pid reused after a job ended without its marca.
    const r = guion(`( sleep 30 & echo $! >"${dir}/ajeno" ) ; ajeno="$(cat "${dir}/ajeno")"
TRABAJOS=("$ajeno"); MARCAS=("${dir}/sin-marca")
echo "vivos $(trabajos_vivos)"
ESPERA_MAXIMA=5; inicio=$SECONDS; esperar_hueco 1; echo "esperó $((SECONDS - inicio))"
kill "$ajeno"`);
    expect(r.stdout, r.stderr).toContain('vivos 0');
    expect(r.stdout).toContain('esperó 0');
  });

  it('gives up after ESPERA_MAXIMA without a free slot, ends the jobs in flight and reports the failure', () => {
    const dir = mkdtempSync(join(tmpdir(), 'n29-espera-'));
    carpetas.push(dir);
    const r = guion(`ESPERA_MAXIMA=2
lanzar "${dir}/fin-1" sleep 30
inicio=$SECONDS
if esperar_hueco 1; then echo "hueco"; else echo "sin hueco tras $((SECONDS - inicio)) s"; matar_trabajos; fi
esperar_trabajos && echo "codigo 0" || echo "codigo 1"
echo "total $((SECONDS - inicio))"`);
    expect(r.stdout, r.stderr).toMatch(/sin hueco tras [23] s/);
    expect(r.stdout).toContain('codigo 1');
    expect(Number(/total (\d+)/.exec(r.stdout)![1])).toBeLessThan(10);
    expect(r.stderr).toContain('ningún trabajo terminó en 2 s');
  });
});

describe('limpiar and the INT/TERM trap', () => {
  it('diario.sh stops its jobs on INT and TERM, then cleans up', () => {
    expect(DIARIO).toContain("trap 'parar 130' INT");
    expect(DIARIO).toContain("trap 'parar 143' TERM");
    expect(DIARIO).toContain('trap limpiar EXIT');
  });

  it('removes every session\'s read-only configuration, and on TERM ends the calls in flight first', async () => {
    const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'n29-parar-')));
    carpetas.push(raiz);
    for (const d of ['priv', 'tmp', 'cache']) mkdirSync(join(raiz, d));
    const guion = `
set -euo pipefail
R="${raiz}"; PRIV="$R/priv"; TMPDIR="$R/tmp"; N29_CACHE="$R/cache"; BLOQUEO="$R/bloqueo"; CONF=""
mkdir -p "$BLOQUEO"
barrer_tmp() { :; }
. "${join(BIN, 'paralelo.sh')}"
${funcion('limpiar')}
${funcion('parar')}
trap limpiar EXIT
trap 'parar 130' INT
trap 'parar 143' TERM
# Two sessions prepared side by side: read-only configurations outside $PRIV.
for s in a b; do
  c="$(mktemp -d "$TMPDIR/29n-claude.XXXXXX")"; echo x >"$c/prompt-1.txt"; mkdir "$c/vacio"; chmod 444 "$c/prompt-1.txt"; chmod 555 "$c/vacio" "$c"
  mkdir -p "$PRIV/sesion-$s"; echo "$c" >"$PRIV/sesion-$s/conf"
done
lanzar "$R/fin-1" sh -c 'echo $$ >"$1"; exec sleep 60' sh "$R/llamada.pid"
touch "$R/listo"
esperar_trabajos || true
`;
    const hijo = spawn(BASH, ['-c', guion], { stdio: 'ignore' });
    const fin = new Promise<number | null>((ok) => hijo.on('exit', (code, signal) => ok(code ?? (signal ? -1 : null))));
    for (let n = 0; n < 100 && !(existsSync(join(raiz, 'listo')) && existsSync(join(raiz, 'llamada.pid'))); n++) await new Promise((ok) => setTimeout(ok, 100));
    const llamada = Number(readFileSync(join(raiz, 'llamada.pid'), 'utf8'));
    hijo.kill('SIGTERM');
    expect(await fin).toBe(143);
    // The call in flight is gone, and so is every configuration and $PRIV.
    expect(spawnSync('kill', ['-0', String(llamada)]).status).not.toBe(0);
    expect(readdirSync(join(raiz, 'tmp'))).toEqual([]);
    expect(existsSync(join(raiz, 'priv'))).toBe(false);
    expect(existsSync(join(raiz, 'bloqueo'))).toBe(false);
  }, 60_000);
});
