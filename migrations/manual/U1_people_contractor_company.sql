-- U1 · Usuarios y roles: empresa contratista de cada persona (10 dic 2026, autorizada por el usuario).
-- DDL MANUAL, NO se ejecuta sola. Se aplica UNA sola vez, con respaldo previo, mediante docker/supply-u1/u1.py
-- (perfil Compose u1-tools: inspect | apply | verify), que exige C1 aplicada (78 tablas) y deja 78 tablas / 261 llaves / 57 CHECK.
-- Motivo: la ficha del usuario («Empresa / contratista») asigna a cada persona una empresa registrada en Contratista
-- (contractor_companies). NULL = «Sin empresa específica / uso general» (personal del contratista activo de la sesión).
-- Solo agrega una columna opcional, su índice y su llave foránea; no cambia ni borra filas (todas quedan en NULL).
ALTER TABLE people
  ADD COLUMN contractor_company_id BIGINT UNSIGNED NULL AFTER photo_file_id,
  ADD KEY fk_people_contractor_company (contractor_company_id, organization_id),
  ADD CONSTRAINT fk_people_contractor_company FOREIGN KEY (contractor_company_id, organization_id)
    REFERENCES contractor_companies (id, organization_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
