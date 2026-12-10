-- U2 · Usuarios y roles: la organización (contratista activo, p. ej. GRUPO GEREZ) como opción propia de «Empresa / contratista»
-- (10 dic 2026, autorizada por el usuario). DDL MANUAL, NO se ejecuta sola. Se aplica UNA sola vez, con respaldo previo, mediante
-- docker/supply-u2/u2.py (perfil Compose u2-tools: inspect | apply | verify), que exige U1 aplicada (78 tablas / 261 llaves /
-- 57 CHECK) y deja 78 tablas / 261 llaves / 58 CHECK.
-- Motivo: con U1, NULL en people.contractor_company_id significaba a la vez «Sin empresa específica / uso general» y «personal
-- del contratista activo». U2 los separa: contractor_is_organization = 1 asigna a la persona a la organización de su sesión
-- (el contratista activo); con 0 y sin empresa queda en «uso general»; una empresa de Contratista exige 0 (lo impone el CHECK).
-- Solo agrega una columna con valor 0 en todas las personas (todas siguen en «uso general») y una regla; no cambia ni borra filas.
ALTER TABLE people
  ADD COLUMN contractor_is_organization BOOLEAN NOT NULL DEFAULT FALSE AFTER contractor_company_id,
  ADD CONSTRAINT ck_people_contractor_assignment
    CHECK (contractor_is_organization IN (0, 1) AND (contractor_is_organization = 0 OR contractor_company_id IS NULL));
