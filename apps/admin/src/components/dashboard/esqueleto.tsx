/** Forma del Dashboard mientras llegan los datos: así nada salta al aparecer. */
export function EsqueletoResumen() {
  const bloque = 'animate-pulse rounded-tarjeta bg-borde';
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">Cargando…</span>
      <div className={`h-60 ${bloque}`} />
      <div className={`h-16 ${bloque}`} />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className={`h-80 xl:col-span-2 ${bloque}`} />
        <div className={`h-80 ${bloque}`} />
      </div>
    </div>
  );
}
