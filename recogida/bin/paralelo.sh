# Sourced by diario.sh (and its tests): background jobs, at most a given number at a time, in plain bash
# without `wait -n` or associative arrays (launchd runs /bin/bash 3.2). Each job writes its exit code to its
# own file (its marca) when it ends; TRABAJOS lists the pids, MARCAS those files, in the same order.
# shellcheck shell=bash
TRABAJOS=()
MARCAS=()
# trabajos_vivos: how many jobs still run (no marca yet, and the process is still there).
trabajos_vivos() {
  local n=0 k=0
  while [ "$k" -lt ${#MARCAS[@]} ]; do
    if [ ! -f "${MARCAS[$k]}" ] && kill -0 "${TRABAJOS[$k]}" 2>/dev/null; then n=$((n + 1)); fi
    k=$((k + 1))
  done
  printf '%s' "$n"
}
# esperar_hueco <limite>: waits until fewer than <limite> jobs run.
esperar_hueco() { while [ "$(trabajos_vivos)" -ge "$1" ]; do sleep 1; done; }
# lanzar <marca> <comando…>: one job in the background; <marca> gets its exit code. The job never runs the ERR trap.
lanzar() {
  local marca="$1"
  shift
  rm -f "$marca" "$marca.tmp"
  (
    trap - ERR
    set +e
    "$@"
    echo "$?" >"$marca.tmp" && mv "$marca.tmp" "$marca"
  ) &
  TRABAJOS+=("$!")
  MARCAS+=("$marca")
}
# esperar_trabajos: waits for every job (one that fails never stops the others); 1 if any ended with an error
# or without its marca.
esperar_trabajos() {
  local p m codigo=0
  for p in ${TRABAJOS[@]+"${TRABAJOS[@]}"}; do wait "$p" || true; done
  for m in ${MARCAS[@]+"${MARCAS[@]}"}; do [ "$(cat "$m" 2>/dev/null)" = 0 ] || codigo=1; done
  TRABAJOS=()
  MARCAS=()
  return $codigo
}
