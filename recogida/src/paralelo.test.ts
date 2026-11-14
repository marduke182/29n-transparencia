/**
 * The parallel Claude calls of diario.sh: the job scheduler of bin/paralelo.sh (plain bash, also /bin/bash 3.2,
 * which launchd runs), and diario.sh --seco with N29_PARALELO=1 and 4 giving the same files and the same log.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const BIN = join(import.meta.dirname, '..', 'bin');
const BASH = existsSync('/bin/bash') ? '/bin/bash' : 'bash';
const carpetas: string[] = [];
const temporal = (prefijo: string) => {
  const c = mkdtempSync(join(tmpdir(), prefijo));
  carpetas.push(c);
  return c;
};
afterAll(() => {
  for (const c of carpetas) rmSync(c, { recursive: true, force: true });
});

describe('bin/paralelo.sh', () => {
  // Five jobs, at most two at a time, the longest first: each logs its start and end; job 3 fails.
  const guion = (limite: number) => `
set -euo pipefail
. "${join(BIN, 'paralelo.sh')}"
dir="$1"
trabajo() { echo "inicio $1" >>"$dir/eventos"; sleep "$2"; echo "fin $1" >>"$dir/eventos"; [ "$1" != 3 ]; }
for i in 1 2 3 4 5; do
  esperar_hueco ${limite}
  lanzar "$dir/fin-$i" trabajo "$i" "$(( (6 - i) % 3 ))"
done
codigo=0
esperar_trabajos || codigo=$?
echo "codigo $codigo" >>"$dir/eventos"
`;

  for (const limite of [1, 2]) {
    it(`runs at most ${limite} at a time, lets every job end when one fails, then reports the failure`, () => {
      const dir = temporal('n29-paralelo-');
      const r = spawnSync(BASH, ['-c', guion(limite), 'prueba', dir], { encoding: 'utf8', timeout: 60_000 });
      expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      const eventos = readFileSync(join(dir, 'eventos'), 'utf8').trim().split('\n');
      let vivos = 0;
      let maximo = 0;
      for (const e of eventos) {
        if (e.startsWith('inicio')) maximo = Math.max(maximo, ++vivos);
        if (e.startsWith('fin')) vivos -= 1;
      }
      expect(maximo).toBe(limite);
      expect(eventos.filter((e) => e.startsWith('fin')).sort()).toEqual(['fin 1', 'fin 2', 'fin 3', 'fin 4', 'fin 5']);
      expect(eventos.at(-1)).toBe('codigo 1');
      for (let i = 1; i <= 5; i++) expect(readFileSync(join(dir, `fin-${i}`), 'utf8').trim()).toBe(i === 3 ? '1' : '0');
    }, 60_000);
  }
});

describe('diario.sh --seco with N29_PARALELO', () => {
  const ensayo = (paralelo: string) => {
    const raiz = join(temporal('n29-seco-paralelo-'), 'salida');
    const r = spawnSync(BASH, [join(BIN, 'diario.sh'), '--fecha', '2026-11-13', '--seco', '--salida', raiz], {
      encoding: 'utf8',
      // Its own output folder: never the live cache, whatever N29_CACHE says.
      env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir(), N29_PARALELO: paralelo, N29_CACHE: '/nonexistent/live-cache' },
    });
    return { raiz, codigo: r.status, salida: `${r.stdout}${r.stderr}` };
  };

  it('gives the same answer files, the same summary and the same log, call by call, with 1 and 4 at a time', () => {
    const uno = ensayo('1');
    const cuatro = ensayo('4');
    expect(uno.codigo, uno.salida).toBe(0);
    expect(cuatro.codigo, cuatro.salida).toBe(0);
    // huella.txt: a sha256 for every file of the run (answers, classifications, adjudications, the merged site, diario.log).
    expect(readFileSync(join(cuatro.raiz, 'huella.txt'), 'utf8')).toBe(readFileSync(join(uno.raiz, 'huella.txt'), 'utf8'));
    const log = (raiz: string) => readFileSync(join(raiz, 'cache', 'ejecuciones', '2026-11-13', 'diario.log'), 'utf8');
    expect(log(cuatro.raiz)).toBe(log(uno.raiz));
    expect(log(uno.raiz)).toMatch(/== busqueda\n5 llamadas: /);
  }, 240_000);

  it('refuses a value that is not a whole number above 0', () => {
    for (const malo of ['0', '-1', 'cuatro', '04']) {
      const r = ensayo(malo);
      expect(r.codigo, malo).not.toBe(0);
      expect(r.salida).toContain('N29_PARALELO debe ser un número entero mayor que 0');
    }
  }, 60_000);
});
