import { AYUDA_CORREO_ADULTO } from '@corexa/shared';
import { Entrada } from '@/components/ui/campo';
import type { ErroresCampos } from '@/lib/formularios';
import { SelectorRelacion } from './selector-relacion';

export interface AdultoEscrito {
  nombre: string;
  relacion: string;
  correo: string;
}

/** A quién se le pide la autorización, cuando quien llena el formulario es menor de edad. */
export function AdultoDelMenor({
  adulto,
  errores,
  alCambiar,
}: Readonly<{
  adulto: AdultoEscrito;
  errores: ErroresCampos;
  alCambiar: (campo: keyof AdultoEscrito, valor: string) => void;
}>) {
  return (
    <>
      <Entrada
        etiqueta="Nombre de tu mamá, papá o tutor"
        autoComplete="off"
        autoCapitalize="words"
        value={adulto.nombre}
        error={errores['adulto.nombre']}
        onChange={(e) => {
          alCambiar('nombre', e.target.value);
        }}
      />
      <SelectorRelacion
        etiqueta="¿Quién es?"
        valor={adulto.relacion}
        error={errores['adulto.relacion']}
        alCambiar={(valor) => {
          alCambiar('relacion', valor);
        }}
      />
      <Entrada
        etiqueta="Su correo"
        type="email"
        inputMode="email"
        autoComplete="off"
        value={adulto.correo}
        error={errores['adulto.correo']}
        ayuda={AYUDA_CORREO_ADULTO}
        onChange={(e) => {
          alCambiar('correo', e.target.value);
        }}
      />
    </>
  );
}
