import type { DocumentoLegal } from '@/legal/tipos';

/** Muestra un texto legal con sus secciones. Los textos son datos, no HTML: nada se interpreta. */
export function DocumentoLegalVista({ documento }: Readonly<{ documento: DocumentoLegal }>) {
  return (
    <article className="flex flex-col gap-5">
      <header>
        <h1 className="text-xl font-bold">{documento.titulo}</h1>
        <p className="mt-1 text-xs text-text-muted">Versión {documento.version}</p>
      </header>
      {documento.secciones.map((seccion) => (
        <section key={seccion.titulo} className="flex flex-col gap-2">
          <h2 className="text-base font-semibold text-text-titulo">{seccion.titulo}</h2>
          {seccion.parrafos.map((parrafo) =>
            typeof parrafo === 'string' ? (
              <p
                key={parrafo}
                className="text-sm leading-relaxed whitespace-pre-line text-text-strong"
              >
                {parrafo}
              </p>
            ) : (
              <ul
                key={parrafo.join('|')}
                className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-text-strong"
              >
                {parrafo.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ),
          )}
        </section>
      ))}
    </article>
  );
}
