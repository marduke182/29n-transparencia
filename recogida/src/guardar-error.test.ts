/**
 * juicio-guardar for the facts and an adjudication: an answer that does not hold leaves only its .error.txt, never an
 * earlier answer file next to it.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const FECHA = '2026-11-10';
let raiz = '';
let ej = '';
const guardar = (...args: string[]) => {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'diario.ts'), 'juicio-guardar', ...args, '--fecha', FECHA], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, N29_CACHE: join(raiz, 'cache'), N29_SITIO: join(raiz, 'sitio') },
  });
  return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
};
beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), 'n29-guardar-error-'));
  ej = join(raiz, 'cache', 'ejecuciones', FECHA);
  mkdirSync(join(ej, 'adjudicado'), { recursive: true });
  mkdirSync(join(raiz, 'sitio'), { recursive: true });
});
afterEach(() => rmSync(raiz, { recursive: true, force: true }));

describe('juicio-guardar: an error removes the answer file it replaces', () => {
  it.each([
    ['adjudicacion', ['--partido', 'pp'], 'adjudicado/pp.json'],
    ['hechos', [], 'hechos.json'],
  ])('%s: a call without output leaves only the .error.txt', (pasada, extra, destino) => {
    writeFileSync(join(ej, destino), '{"anterior": true}\n');
    const r = guardar('--pasada', pasada, ...extra, '--salidas', '');
    expect(r.codigo, r.salida).toBe(1);
    expect(existsSync(join(ej, destino))).toBe(false);
    expect(readFileSync(join(ej, `${destino}.error.txt`), 'utf8')).toContain('sin salida');
  });
});
