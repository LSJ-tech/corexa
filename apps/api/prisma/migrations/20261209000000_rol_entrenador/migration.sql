-- ===========================================================================
-- Rol "entrenador" (pedido del usuario el 2026-12-04): hace lo operativo del gimnasio,
-- pero no ve lo contable (ingresos del mes, reportes y Excel de pagos).
-- ===========================================================================

-- El valor nuevo no se usa en esta migración (PostgreSQL no lo permite en la misma
-- transacción en que se crea).
ALTER TYPE "rol_usuario" ADD VALUE IF NOT EXISTS 'entrenador';
