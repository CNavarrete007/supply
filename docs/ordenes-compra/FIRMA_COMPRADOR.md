# Órdenes de Compra · Firma «Compró / Comprador» en el Formato de Orden de Compra (8 dic 2026)

Autorizado por el usuario: «habilitar el guardado de firmas del (Compró / Comprador) en los números de OC en la tarjeta 6 de
"Formato de orden de compra"». Decisiones tomadas:

- **Master Admin a nombre del comprador.** Un Master Admin dibuja, pega o carga la firma del comprador **asignado a la OC** y
  confirma que es suya y que tiene su autorización. Los compradores no necesitan iniciar sesión. Queda registrado quién la
  capturó, con qué sesión, a nombre de quién, cuándo y la huella SHA-256 del contenido de la OC firmada.
- **No se reemplaza.** Solo se guarda en OC **sin** firma de comprador. Una firma existente, incluida la importada del sistema
  anterior, se conserva. Cambiarla requeriría una nueva revisión de la OC, que sigue bloqueada.

| Paso en la interfaz | Qué guarda | Endpoint |
|---|---|---|
| **Formato de Orden de Compra** (tarjeta 6) → recuadro **Compró / Comprador** → casilla de confirmación → **💾 Guardar firmas digitales** | La imagen PNG en el almacenamiento privado de la API y una fila en `signature_evidence`. La fila guarda: rol `buyer`, firmante = comprador de la OC, quién capturó y su sesión, confirmación (texto y fecha), y las huellas SHA-256 de la imagen, del contenido de la revisión y de la evidencia. También registra el evento en el historial de la OC y la bitácora. | `POST /api/v1/purchase-orders/{id}/signatures/buyer` |
| (al abrir el formato de una OC con firma registrada en SupplyFlow) | Lee la imagen privada para la vista previa y la impresión, y comprueba que la OC conserva el contenido firmado (`content_matches`). | `GET /api/v1/purchase-orders/{id}/signatures/buyer` |
| (al abrir la tarjeta 6) | Diagnóstico de la cuenta, sin secretos. Si el guardado no está habilitado, aparece un aviso amarillo. | `GET /api/v1/purchase-orders/write-status` |

Después de guardar aparece un aviso verde: «Firma «Compró / Comprador» de … registrada en OC-… (fecha), capturada por … a su
nombre. La OC no se modificó y esta firma ya no se reemplaza.» Además:

- El estado del recuadro cambia a «Firma registrada en SupplyFlow · fecha · capturó …».
- La vista previa e **Imprimir / PDF** de la tarjeta 6 muestran la imagen con la nota «Firma «Compró» de … registrada en
  SupplyFlow el …, capturada por … a su nombre».
- El historial de **Revisión y autorización** dice «OC-… firma del comprador registrada».

**Sigue bloqueado:**

- las firmas **Preparó** y **Autorizó**: son de autorización. Se dibujan y se imprimen en la sesión, pero no se guardan, y el
  documento lo indica;
- reemplazar o borrar una firma;
- emitir, autorizar y editar OC, MODIFICAR OC, y aprobar o rechazar solicitudes.

## Reglas (el servidor es la autoridad)

- Sesión de **Master Admin** y CSRF (`X-SF-CSRF` igual a la cookie `sf_csrf`, mismo origen).
- Formato del envío: JSON de 3 MB como máximo, `Idempotency-Key` (uuid) y bloqueo por organización. La operación es atómica.
- El cuerpo admite **solo** `buyer_id`, `image` y `consent`:
  - `consent` debe ser exactamente `true`.
  - `image` debe ser una data URL **PNG** de 2 MB como máximo, de 16 a 5000 px por lado, con firma PNG inicial y bloque `IEND`.
  - El navegador convierte a PNG todo trazo, imagen pegada o imagen cargada.
- Se firma la **revisión vigente** de una OC no cancelada ni sustituida (`NOT_CURRENT_VERSION`, `PO_CLOSED`).
- La OC debe tener comprador asignado (`BUYER_REQUIRED`) y ese comprador debe estar activo (`BUYER_INACTIVE`). No se exige que
  tenga acceso a SupplyFlow.
- `buyer_id` debe ser el comprador que mostraba la pantalla. Si cambió, responde `BUYER_CHANGED` y la pantalla recarga.
- Si la OC ya tiene una firma de comprador (`signature_role` con «buy» o «compr», también importada), responde
  `SIGNATURE_EXISTS` (409) y no escribe nada.
- **Repetir el mismo envío con la misma clave** devuelve la misma firma (200, «repetición») sin duplicar. Si se cambia la firma o
  la casilla, se usa otra clave.
- La OC, sus partidas y montos **no se tocan**: solo se insertan filas en `files`, `signature_evidence`, `workflow_events`,
  `audit_events` e `idempotency_keys`.

**Huella del contenido** (`document_sha256`, versión `sf-po-sign-v1`): SHA-256 del JSON canónico de la revisión firmada. Incluye
folio, versión, revisión, proveedor, fechas, moneda, subtotal, impuestos, total y, por partida, número, descripción, unidad,
cantidad, precio, subtotal y estatus. El GET responde `content_matches: false` si la fila de la OC cambiara después.

**Archivo:** volumen Docker `supply_supplyflow_api_writable` → `writable/supplyflow_po/files/{organización}/{sha256}`, con
almacenamiento `supplyflow_po_private_v1` y permisos 0640. No es accesible desde el sitio público. La cuenta de solo lectura de
la API no lee la imagen. **El respaldo SQL no incluye las imágenes**: respalda ese volumen junto con el SQL antes de mover de
equipo, igual que los PDF de Cotizaciones.

## Cuenta SQL `supplyflow_powrite_local` (14 → 19 permisos)

Es la misma cuenta de la solicitud de modificación (`SOLICITUD_MODIFICACION.md`). Se agregan **5 permisos de tabla**:

| Permiso | Nuevas tablas | Para qué |
|---|---|---|
| SELECT (+3) | `files`, `purchase_order_items`, `signature_evidence` | Reutilizar la imagen si ya existe, calcular la huella del contenido y detectar una firma de comprador previa |
| INSERT (+2) | `files`, `signature_evidence` | Registrar la imagen y la evidencia |

Sigue sin INSERT ni UPDATE sobre `purchase_orders`, sin UPDATE sobre `signature_evidence` y `files`, y sin DELETE en ninguna
tabla. Lo comprueba `tests/powrite_contract_check.py`. **No requiere migraciones.**

## Activación en la PC (requiere tu autorización)

Tu equipo ya tiene la cuenta powrite con 14 permisos, así que solo se agregan los 5 nuevos. Ejecuta los pasos en
**PowerShell**, desde `C:\Dev\supply`.

**Paso 0 · Código y variables.** Primero `git pull` de la rama. Después arma `$root`, `$priv` y `$compose` con el bloque de
arranque de `CLAUDE.md`. Ese bloque ya incluye `compose.supply-powrite.yml` porque existe su secreto.

```powershell
$root = 'C:\Dev\supply'
$priv = $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR
```

**Paso 1 · Respaldo previo.**

```powershell
$backup = Join-Path $priv ("backups\antes-firma-comprador-" + (Get-Date -Format 'yyyyMMdd-HHmm') + ".sql")
& docker.exe @compose exec -T db sh -c 'MYSQL_PWD=$(cat /run/secrets/root_password) mariadb-dump -uroot --single-transaction --routines --triggers --events --default-character-set=utf8mb4 --result-file=/tmp/antes-firma.sql supplyflow_dev'
& docker.exe cp supply-db-1:/tmp/antes-firma.sql $backup
& docker.exe @compose exec -T db rm -f /tmp/antes-firma.sql
Get-Item $backup | Select-Object Name, Length
```

El respaldo debe pesar varios MB. Si pesa 0 o hay un error, **detente**.

**Paso 2 · Comprobar sin cambiar nada.** Debe responder `"error_code": "PRIVILEGES_INCOMPLETE"`, porque faltan los 5 permisos
nuevos. Si dice `SQL_CREDENTIAL_MISMATCH` o `SQL_ACCOUNT_MISSING`, **detente**.

```powershell
& docker.exe @compose --profile powrite-tools run --rm powrite-db-tools verify
```

**Paso 3 · Agregar los permisos.** Ambos comandos deben responder `"result": "PASS"`, `"grants": 19` y `"column_grants": 0`.
`provision` solo otorga los permisos que faltan. No crea otra cuenta ni modifica datos (`"source_rows_changed": false`).

```powershell
& docker.exe @compose --profile powrite-tools run --rm powrite-db-tools provision
& docker.exe @compose --profile powrite-tools run --rm powrite-db-tools verify
```

**Paso 4 · Reiniciar la API.** No hacen falta variables ni secretos nuevos: el código llega con `git pull`, porque
`backend/app` está montado. `restart` conserva la configuración del contenedor, así que no hace falta recrearlo. Debe
quedar `healthy`.

```powershell
& docker.exe @compose restart api
& docker.exe @compose ps api
```

**Paso 5 · Comprobar.**

1. Con tu sesión de Master Admin abre `http://localhost:8080/api/v1/purchase-orders/write-status`. Debe decir `"enabled":true`, `"code":"OK"` y `"expected_grants":19`.
2. Recarga con **Ctrl+F5**. Ve a Órdenes de Compra → Formato de Orden de Compra y elige una OC **sin** firma de comprador.
3. Dibuja la firma en «Compró / Comprador», marca la confirmación y presiona **💾 Guardar firmas digitales**.
4. En las OC importadas que ya tienen firma de comprador, la pantalla dice «se conserva y no se reemplaza». Es lo esperado.
5. Después de la primera firma real, ejecuta en phpMyAdmin `tests/sql/po_buyer_signatures_check.sql`. Es solo lectura y debe
   dar `anomalias = 0` en las 8 verificaciones.

Si aparece «A la cuenta de escritura de Órdenes de Compra le faltan permisos», vuelve a ejecutar el paso 3.

## Pruebas

| Prueba | Tipo | Resultado (sandbox sintético) |
|---|---|---|
| `tests/powrite_contract_check.py` | Estático: PHP = `provision.py` (19 permisos); sin UPDATE en `signature_evidence`/`files`; partidas solo lectura; sin DELETE | 13/13 |
| `tests/po_signature_http_check.py` | HTTP, **escribe** (`SF_SYNTHETIC_WRITES=1`). Cubre: 401/403/CSRF/415/413, 11 rechazos 422 por campo y 404. También las reglas del servidor (sin comprador, comprador inactivo o cambiado, firma importada, cancelada, revisión anterior), 201, repetición, conflicto de clave, «no se reemplaza», OC sin cambios, imagen idéntica por SHA-256, historial y que no hay rutas para borrar o reemplazar firmas ni para Preparó/Autorizó | 50/50 |
| `tests/frontend/po_signature_write_ui_e2e.cjs` | Navegador, **escribe**. Recorre: dibujar, confirmar y guardar con un corte de red después de guardar (la misma clave da «repetición»); estado e impresión con la nota; «no se reemplaza»; otra sesión firma primero (`SIGNATURE_EXISTS` y recarga); y la OC con firma importada | 27/27 |
| `tests/frontend/purchase_orders_ui_e2e.cjs` | Navegador, solo lectura: confirmación obligatoria; el POST abortado da «sin respuesta» y el reintento usa la misma clave | 131/131 |
| `tests/po_modification_request_http_check.py`, `tests/frontend/po_modification_write_ui_e2e.cjs` | La solicitud de modificación sigue igual con la cuenta de 19 permisos | 52/52 · 22/22 |
| `tests/frontend/po_format.test.mjs`, `po_write.test.mjs`, `po_review.test.mjs` | Unidades: bloqueos, confirmación, cuerpo del POST, mensajes, errores, impresión con firma registrada e historial | 469/469 en total |
| `tests/sql/po_buyer_signatures_check.sql` | SQL, solo lectura (8 verificaciones) | 0 anomalías |

En el sandbox, las OC sintéticas de rechazo se crean con `seed_po_sign.sql`: OC-QA-N001 sin comprador, OC-QA-N002 con
comprador inactivo y OC-QA-L001 con firma «importada». Las OC para firmar se crean con `seed_po_modw.sql`.

## Limitaciones conocidas

- La imagen de las firmas **importadas** del sistema anterior no se muestra en la vista previa. Solo aparece su estado
  «Firma registrada en SupplyFlow · fecha».
- El botón **PDF** de la Matriz de órdenes (archivo generado) sigue imprimiendo los recuadros «[ Firma ]» vacíos. La firma
  registrada aparece en **Imprimir / PDF** de la tarjeta 6.
- SupplyFlow no autentica al comprador. Por eso la evidencia lo dice: la sesión del firmante queda vacía, y la captura y la
  confirmación son del Master Admin que la registró.
