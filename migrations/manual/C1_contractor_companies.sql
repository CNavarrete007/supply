-- C1 · Contratista: empresas contratistas registradas dentro de la organización (3 dic 2026).
-- DDL MANUAL, NO se ejecuta sola. Se aplica UNA sola vez, con respaldo previo y autorización, mediante
-- docker/supply-c1/c1.py (perfil Compose c1-tools: inspect | apply | verify), que exige 77 tablas antes y deja 78.
-- Motivo: `organizations` es la raíz de todo el sistema (cada fila es una organización con sus propios usuarios y datos);
-- las empresas que se registran desde «Guardar contratista» viven en esta tabla, dentro de la organización de la sesión.
-- La empresa de la sesión sigue siendo la fila de `organizations` (se edita con PUT /contractors/{id} como antes).
-- No modifica tablas existentes ni datos. Agrega 1 tabla, 4 llaves foráneas y 2 CHECK.

CREATE TABLE contractor_companies (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  public_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  legal_name VARCHAR(255) NOT NULL,
  tax_identifier VARCHAR(64) NULL,
  phone VARCHAR(80) NULL,
  email VARCHAR(254) NULL,
  postal_address TEXT NULL,
  logo_file_id BIGINT UNSIGNED NULL,
  status_code VARCHAR(24) NOT NULL DEFAULT 'active',
  row_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL,
  updated_at DATETIME(6) NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_contractor_companies_public (public_id),
  UNIQUE KEY uq_contractor_companies_id_org (id, organization_id),
  KEY ix_contractor_companies_org_name (organization_id, legal_name),
  CONSTRAINT fk_contractor_companies_org FOREIGN KEY (organization_id) REFERENCES organizations (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_contractor_companies_logo FOREIGN KEY (logo_file_id, organization_id) REFERENCES files (id, organization_id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_contractor_companies_creator FOREIGN KEY (created_by, organization_id) REFERENCES users (id, organization_id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_contractor_companies_updater FOREIGN KEY (updated_by, organization_id) REFERENCES users (id, organization_id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_contractor_companies_status CHECK (status_code IN ('active', 'inactive')),
  CONSTRAINT ck_contractor_companies_version CHECK (row_version >= 1)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_nopad_ai_ci;
