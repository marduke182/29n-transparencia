/**
 * The seal of a Claude session (sellar / verificar_sello): hashed in batches, with the cache part computed once for
 * sessions sealed together. The output must equal the old algorithm's (one shasum per file) byte for byte.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const BIN = join(import.meta.dirname, '..', 'bin');
const BASH = existsSync('/bin/bash') ? '/bin/bash' : 'bash';
const DIARIO = readFileSync(join(BIN, 'diario.sh'), 'utf8');
const carpetas: string[] = [];
afterAll(() => {
  for (const c of carpetas) rmSync(c, { recursive: true, force: true });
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
const FUNCIONES = ['rutas_sesion', 'sha256_lote', 'huellas_cache', 'huellas_ejecucion', 'huellas_protegidas', 'dir_sesion', 'sellar', 'verificar_sello', 'sello_roto'];

// The seal as it was before: one shasum per file, the cache hashed again for every session.
const ANTIGUO = `
huellas_antiguas() {
  local pasada="$1" rutas
  (
    cd "$EJ" || exit 1
    if rutas="$(rutas_sesion "$pasada")"; then
      find . -type f ! -path './claude/*' ! -name diario.log ! -name etapas.tsv ! -name gasto.tsv -print | { grep -v -x -F -f "$rutas" || true; }
    else
      find . -type f ! -path './busqueda/*' ! -path './equidad/*' ! -path './clasificacion/*' ! -path './adjudicado/*' \\
        ! -name 'hechos.json*' ! -path './claude/*' ! -name diario.log ! -name etapas.tsv ! -name gasto.tsv -print
    fi
  ) | LC_ALL=C sort | while IFS= read -r f; do shasum -a 256 "$EJ/$f"; done
  if [ -d "$N29_CACHE/docs" ]; then
    (cd "$N29_CACHE" && find docs -type f -print) | LC_ALL=C sort | while IFS= read -r f; do shasum -a 256 "$N29_CACHE/$f"; done
  fi
  if [ -f "$N29_CACHE/bloqueados.json" ]; then shasum -a 256 "$N29_CACHE/bloqueados.json"; fi
}
`;

function escena(cuerpo: string) {
  const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'n29-sello-')));
  carpetas.push(raiz);
  const archivos: Record<string, string> = {
    'ej/base.sha': 'abc\n',
    'ej/diario.log': 'log\n',
    'ej/etapas.tsv': 'x\n',
    'ej/claude/copia.json': '{}\n',
    'ej/busqueda/b1.json': 'b\n',
    'ej/clasificacion/01.json': 'c1\n',
    'ej/clasificacion/02.json': 'c2\n',
    'ej/lotes/clasificar-01.rutas.txt': './clasificacion/01.json\n',
    'ej/lotes/clasificar-02.rutas.txt': './clasificacion/02.json\n',
    'ej/lotes/un lote con espacios.json': '[]\n',
    'ej/hechos.json': 'h\n',
    'cache/docs/a.txt': 'a\n',
    'cache/docs/con espacio.txt': 'espacio\n',
    'cache/docs/sub dir/otro doc.pdf': 'pdf\n',
    'cache/docs/Z.txt': 'z\n',
    'cache/bloqueados.json': '[]\n',
  };
  for (const [ruta, texto] of Object.entries(archivos)) {
    mkdirSync(dirname(join(raiz, ruta)), { recursive: true });
    writeFileSync(join(raiz, ruta), texto);
  }
  mkdirSync(join(raiz, 'priv'), { recursive: true });
  const guion = `
set -euo pipefail
R="${raiz}"; N29_CACHE="$R/cache"; EJ="$R/ej"; PRIV="$R/priv"
${FUNCIONES.map(funcion).join('\n')}
${ANTIGUO}
${cuerpo}
`;
  const r = spawnSync(BASH, ['-c', guion], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME }, timeout: 60_000 });
  return { raiz, codigo: r.status, salida: r.stdout, error: r.stderr };
}

describe('sello de una sesión', () => {
  it('equals the one-shasum-per-file seal, for a retry-style and for a free-form session, with spaces in names', () => {
    const r = escena(`
for s in busqueda clasificacion-01 clasificacion-02; do
  huellas_antiguas "$s" >"$R/viejo-$s.txt"
  huellas_protegidas "$s" >"$R/nuevo-$s.txt"
  cmp "$R/viejo-$s.txt" "$R/nuevo-$s.txt"
done
grep -c 'con espacio.txt' "$R/nuevo-busqueda.txt"
grep -c 'un lote con espacios.json' "$R/nuevo-busqueda.txt"
wc -l <"$R/nuevo-clasificacion-01.txt" | tr -d ' '
`);
    expect(r.codigo, r.error).toBe(0);
    expect(r.salida.trim().split('\n')).toEqual(['1', '1', '12']);
  });

  it('reuses a cache part computed earlier: the same seal file as computing it each time', () => {
    const r = escena(`
huellas_cache >"$PRIV/cache.txt"
for s in clasificacion-01 clasificacion-02; do
  sellar "$s" "$PRIV/cache.txt"
  huellas_antiguas "$s" >"$R/viejo.txt"
  cmp "$(dir_sesion "$s")/sello.txt" "$R/viejo.txt"
done
echo ok
`);
    expect(r.codigo, r.error).toBe(0);
    expect(r.salida.trim()).toBe('ok');
  });

  it('verification hashes the cache again: a document changed after sealing is detected', () => {
    const r = escena(`
huellas_cache >"$PRIV/cache.txt"
sellar clasificacion-01 "$PRIV/cache.txt"
verificar_sello clasificacion-01 && echo limpio
printf 'cambiado\\n' >"$N29_CACHE/docs/sub dir/otro doc.pdf"
verificar_sello clasificacion-01 || echo detectado
printf 'pdf\\n' >"$N29_CACHE/docs/sub dir/otro doc.pdf"
printf 'nuevo\\n' >"$N29_CACHE/docs/nuevo.txt"
verificar_sello clasificacion-01 || echo detectado-nuevo
`);
    expect(r.codigo, r.error).toBe(0);
    expect(r.salida).toContain('limpio');
    expect(r.salida).toContain('detectado\n');
    expect(r.salida).toContain('detectado-nuevo');
    expect(r.salida).toContain('archivos protegidos cambiados');
  });

  it('checks against a cache part computed after the calls, shared by the group: the same verdict as hashing it itself', () => {
    const r = escena(`
huellas_cache >"$PRIV/huellas-cache.txt"
for s in clasificacion-01 clasificacion-02; do sellar "$s" "$PRIV/huellas-cache.txt"; done
huellas_cache >"$PRIV/huellas-cache.ahora.txt"
for s in clasificacion-01 clasificacion-02; do verificar_sello "$s" "$PRIV/huellas-cache.ahora.txt" && echo "limpio $s"; done
printf 'cambiado\\n' >"$N29_CACHE/docs/a.txt"
huellas_cache >"$PRIV/huellas-cache.ahora.txt"
for s in clasificacion-01 clasificacion-02; do verificar_sello "$s" "$PRIV/huellas-cache.ahora.txt" || echo "detectado $s"; verificar_sello "$s" || echo "detectado-solo $s"; done
# The seal's own cache part never checks it (it would compare the seal with itself).
verificar_sello clasificacion-01 "$PRIV/huellas-cache.txt" || echo rechazado
`);
    expect(r.codigo, r.error).toBe(0);
    for (const s of ['clasificacion-01', 'clasificacion-02']) {
      expect(r.salida).toContain(`limpio ${s}`);
      expect(r.salida).toContain(`detectado ${s}`);
      expect(r.salida).toContain(`detectado-solo ${s}`);
    }
    expect(r.salida).toContain('la huella de la caché del sello no vale para comprobarlo\nrechazado');
  });

  it('huellas_cache fails when a document cannot be read, with or without pipefail, also inside an if; a broken check is remembered', () => {
    const r = escena(`
chmod 000 "$N29_CACHE/docs/a.txt"
if huellas_cache >/dev/null 2>&1; then echo "con pipefail: 0"; else echo "con pipefail: fallo"; fi
set +o pipefail
if huellas_cache >/dev/null 2>&1; then echo "sin pipefail: 0"; else echo "sin pipefail: fallo"; fi
set -o pipefail
chmod 644 "$N29_CACHE/docs/a.txt"
huellas_cache >/dev/null && echo "legible: 0"
[ ! -e "$PRIV/sello-roto" ] && echo "sin marca"
sellar clasificacion-01
printf 'cambiado\\n' >"$N29_CACHE/docs/a.txt"
verificar_sello clasificacion-01 >/dev/null || echo detectado
[ -e "$PRIV/sello-roto" ] && echo "marca de sello roto"
`);
    expect(r.codigo, r.error).toBe(0);
    expect(r.salida.trim().split('\n')).toEqual(['con pipefail: fallo', 'sin pipefail: fallo', 'legible: 0', 'sin marca', 'detectado', 'marca de sello roto']);
  });
});
