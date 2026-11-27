-- Un envío "incierto" es uno que pudo haber llegado aunque no se confirmó (sin respuesta,
-- error 5xx o proceso interrumpido). Cuenta dentro de los 3 avisos morosos del ciclo.
ALTER TABLE "recordatorios" ADD COLUMN "incierto" BOOLEAN NOT NULL DEFAULT false;

UPDATE "recordatorios" SET "incierto" = true WHERE "error" = 'resultado incierto';

GRANT UPDATE ("incierto") ON "recordatorios" TO corexa_aplicacion;
