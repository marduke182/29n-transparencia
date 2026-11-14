# Sourced by diario.sh (and its tests): background jobs, at most a given number at a time, in plain bash
# without `wait -n` or associative arrays (launchd runs /bin/bash 3.2). Each job writes its exit code to its
# own file (its marca) when it ends; TRABAJOS lists the pids, MARCAS those files, in the same order.
# shellcheck shell=bash
TRABAJOS=()
MARCAS=()
# ESPERA_MAXIMA: seconds esperar_hueco waits for a free slot at most, in all; then the stage fails.
ESPERA_MAXIMA="${ESPERA_MAXIMA:-14400}"
# trabajos_vivos: how many jobs still run: no marca yet, and still one of this shell's running jobs (`jobs -p`
# after `jobs` drops the ended ones). Never `kill -0`: a pid reused by another process would count forever.
trabajos_vivos() {
  local n=0 k=0 vivos
  jobs >/dev/null
  vivos=" $(jobs -p | tr '\n' ' ') "
  while [ "$k" -lt ${#MARCAS[@]} ]; do
    if [ ! -f "${MARCAS[$k]}" ]; then
      case "$vivos" in *" ${TRABAJOS[$k]} "*) n=$((n + 1)) ;; esac
    fi
    k=$((k + 1))
  done
  printf '%s' "$n"
}
# esperar_hueco <limite>: waits until fewer than <limite> jobs run; 1 after ESPERA_MAXIMA seconds without one.
esperar_hueco() {
  local hasta=$((SECONDS + ESPERA_MAXIMA))
  while [ "$(trabajos_vivos)" -ge "$1" ]; do
    if [ "$SECONDS" -ge "$hasta" ]; then
      echo "ningún trabajo terminó en $ESPERA_MAXIMA s: se paran los que siguen en marcha" >&2
      return 1
    fi
    sleep 1
  done
}
# lanzar <marca> <comando…>: one job in the background; <marca> gets its exit code. The job never runs the ERR trap.
lanzar() {
  local marca="$1"
  shift
  rm -f "$marca" "$marca.tmp"
  (
    trap - ERR INT TERM
    set +e
    "$@"
    echo "$?" >"$marca.tmp" && mv "$marca.tmp" "$marca"
  ) &
  TRABAJOS+=("$!")
  MARCAS+=("$marca")
}
# matar_arbol <pid>: ends a process and everything it started (a job, its subshells, claude), children first.
matar_arbol() {
  local hijo
  for hijo in $(pgrep -P "$1" 2>/dev/null); do matar_arbol "$hijo"; done
  kill -TERM "$1" 2>/dev/null || true
}
# matar_trabajos: ends every job still running (on a signal, or when esperar_hueco gave up), without waiting.
matar_trabajos() {
  local k=0
  while [ "$k" -lt ${#TRABAJOS[@]} ]; do
    [ -f "${MARCAS[$k]}" ] || matar_arbol "${TRABAJOS[$k]}"
    k=$((k + 1))
  done
}
# esperar_trabajos: waits for every job (one that fails never stops the others); 1 if any ended with an error
# or without its marca.
esperar_trabajos() {
  local p m codigo=0
  for p in ${TRABAJOS[@]+"${TRABAJOS[@]}"}; do wait "$p" 2>/dev/null || true; done
  for m in ${MARCAS[@]+"${MARCAS[@]}"}; do [ "$(cat "$m" 2>/dev/null)" = 0 ] || codigo=1; done
  TRABAJOS=()
  MARCAS=()
  return $codigo
}
