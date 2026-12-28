import type { ConexionBD } from '../../src/lib/db/index.js';

/**
 * Busca un texto, sin distinguir mayúsculas, en todas las columnas de texto y JSON de `public`,
 * y devuelve `tabla.columna` donde aparece. Sirve para comprobar que un dato borrado no quedó en
 * ninguna parte, ni siquiera en tablas que se creen después. Se usa con la conexión del migrador.
 */
export async function buscarTexto(prisma: ConexionBD['prisma'], texto: string): Promise<string[]> {
  const columnas = await prisma.$queryRaw<{ nombre: string; consulta: string }[]>`
    SELECT c.table_name || '.' || c.column_name AS "nombre",
           format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE strpos(lower(%I::text), lower($1)) > 0) AS "esta"',
                  c.table_name, c.column_name) AS "consulta"
    FROM information_schema.columns c
    JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND c.table_name <> '_prisma_migrations'
      AND (c.data_type IN ('text', 'character varying', 'character', 'json', 'jsonb')
           OR c.udt_name IN ('_text', '_varchar', '_bpchar'))
    ORDER BY 1`;
  const encontradas: string[] = [];
  for (const { nombre, consulta } of columnas) {
    const [fila] = await prisma.$queryRawUnsafe<{ esta: boolean }[]>(consulta, texto);
    if (fila?.esta === true) encontradas.push(nombre);
  }
  return encontradas;
}
