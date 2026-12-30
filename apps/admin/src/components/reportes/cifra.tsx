/** "1.147": las cantidades también llevan punto de miles. */
export const cantidad = (numero: number): string => numero.toLocaleString('es-CL');

/** Un total con su nombre arriba y una aclaración abajo. */
export function Cifra({
  nombre,
  valor,
  nota,
}: Readonly<{ nombre: string; valor: string; nota: string }>) {
  return (
    <div className="min-w-0">
      <p className="text-sm text-text-muted">{nombre}</p>
      <p className="cifras text-xl font-bold break-words text-text-titulo sm:text-2xl">{valor}</p>
      <p className="text-sm text-text-muted">{nota}</p>
    </div>
  );
}
