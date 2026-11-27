-- El número de un aviso moroso no está limitado a 3: el máximo de CLAUDE.md §12 es de
-- enviados con éxito, así que un omitido o fallido deja paso a otro 7 días después, con
-- el número siguiente. Los demás tipos siguen igual.
ALTER TABLE "recordatorios"
  DROP CONSTRAINT "recordatorios_numero_check",
  ADD CONSTRAINT "recordatorios_numero_check"
    CHECK ("numero" >= 1 AND ("tipo" = 'moroso' OR "numero" <= 3));
