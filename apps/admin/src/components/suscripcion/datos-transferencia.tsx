/** Los datos de la cuenta de COREXA a la que el gimnasio transfiere. */
export function DatosTransferencia({ datos }: Readonly<{ datos: string | null }>) {
  if (datos === null) {
    return (
      <p className="text-text-strong">
        Todavía no hay datos de transferencia cargados. Pídelos a quien te contactó de COREXA.
      </p>
    );
  }
  return (
    <>
      <p className="text-sm text-text-muted">Transfiere a esta cuenta:</p>
      <pre className="mt-2 whitespace-pre-wrap break-words rounded-control bg-surface p-3 font-sans text-sm text-text-titulo">
        {datos}
      </pre>
    </>
  );
}
