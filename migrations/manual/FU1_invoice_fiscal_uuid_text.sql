-- FU1 · Factura: «UUID / Folio fiscal» de captura libre y sin límite propio (9 dic 2026).
-- DDL MANUAL, NO se ejecuta sola. Se aplica UNA sola vez, con respaldo previo y autorización, mediante
-- docker/supply-fu1/fu1.py (perfil Compose fu1-tools: inspect | apply | verify), que exige la columna en su forma original
-- (VARCHAR(64) ASCII) y comprueba que los valores existentes no cambien.
-- Motivo: el usuario pidió capturar cualquier carácter (acentos, ñ, símbolos) sin un límite definido. VARCHAR(64) ASCII solo admitía
-- 64 caracteres sin acentos. MEDIUMTEXT utf8mb4 guarda hasta 16 MB, más que lo que admite una petición de la API (12 MB): la
-- aplicación ya no impone un límite al campo. La colación binaria conserva la comparación exacta que tenía ascii_bin.
-- No cambia tablas, llaves, índices, CHECK ni cuentas; los permisos de columna sobre fiscal_uuid se conservan.
ALTER TABLE invoices MODIFY COLUMN fiscal_uuid MEDIUMTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin NULL;
