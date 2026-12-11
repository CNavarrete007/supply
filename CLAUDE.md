# SupplyFlow — Contexto de continuidad para Claude Code

**Fecha del handoff:** 9 de noviembre de 2026.  
**Fuente de código:** `supply (2).zip` compartido por el usuario (raíz interna `supply/`).  
**SHA-256 del ZIP recibido:** `6fe50d6ddeb37ad5d35583510d68758044aeeda5cf7c9fca58d8163f885a99f8`.  
**Estado:** desarrollo LOCAL, NO producción ni liberación empresarial.

## Misión

Continuar el desarrollo real de SupplyFlow (módulo de Compras de Grupo Gerez), migrando fielmente los procesos de un sistema Google Apps Script a **React + Vite + Tailwind CSS 4, API PHP/CodeIgniter 4.7.5, MariaDB 11.8.9 y Docker Compose**. Priorizar funciones operables, seguridad, trazabilidad y fidelidad de los procesos originales. No sustituir funciones del sistema original por un prototipo superficial. Responder en español y entregar cambios tangibles con pruebas y lista de archivos, evitando una sucesión interminable de preflights.

## Arquitectura que se verificó en el ZIP

- React/Vite bajo `src/`, interfaz principal en `src/views/recovery/RequisitionRecovery.jsx`; cliente de recuperación en `src/views/recovery/api.js`; autenticación frontend en `src/apiAuth.js`.
- API en `backend/app/Controllers/`, `backend/app/Libraries/`, rutas explícitas en `backend/app/Config/Routes.php`.
- `package-lock.json` y `backend/composer.lock` existen. Respetarlos; no actualizar dependencias de manera indiscriminada.
- Docker se compone mediante **múltiples archivos superpuestos**, no mediante `docker-compose.yml` por sí solo. Archivos: `docker-compose.yml`, `compose.supply-db.yml`, `compose.supply-dev.yml`, `compose.supply-auth.yml`, `compose.supply-reqwrite.yml`, `compose.supply-recovery.yml`, opcional `compose.supply-dbadmin.yml`.
- El proyecto Compose en la PC original se llama `supply`. El puerto de Nginx es `127.0.0.1:8080`; phpMyAdmin opcional `127.0.0.1:8081`.
- La configuración de desarrollo de frontend usa Node 24 dentro de Docker y `npm ci` a partir de los archivos lock, guardando dependencias en un volumen Linux. Backend API usa una imagen PHP construida desde `backend/Dockerfile` y la versión fija de CodeIgniter.
- Privados FUERA del proyecto: ruta de ejemplo `C:\Dev\supply-docker-private`, definida con `SUPPLYFLOW_LOCAL_PRIVATE_DIR`; se requieren secretos y montajes adicionales. Los secretos **no** están en el ZIP.
- Los README antiguos (`README.md` y `backend/README.md`) corresponden a etapas tempranas y **están desactualizados** respecto del código real; verificar el código y el estado de la DB, no basarse solo en esos README.

## Historia técnica y funcional consolidada

1. **Base v0.1/v0.2:** esquema MariaDB, API CodeIgniter y entorno de desarrollo Docker. Datos importados desde una copia de Google Apps Script; documentos históricos requieren atención especial.
2. **v0.3:** autenticación, usuarios y sesiones del servidor. **v0.4:** catálogos de clientes/proveedores. **v0.5:** Matriz General. **v0.6:** Dashboard/Reportes conectados a MariaDB. **v0.7:** borradores nuevos de requisiciones transaccionales, preservando históricos importados.
3. **RF1-HF3:** reconstrucción de la interfaz/funciones de Requisiciones basadas en seis tarjetas originales: Registro de requisición, Sin requisición/Regularización, Matriz de requisiciones, Catálogo de categorías, Crear desde historial, Control de cambios. Instalado en Windows con pruebas offline y Docker; no equivale a migración completa del Google Apps Script. Repositorio original y backups privados preservados.
4. **RF1 Provision:** cuenta SQL técnica `supplyflow_recovery_local` con **38 privilegios específicos**, sin privilegios globales. Se endurecieron ACL del directorio de secretos en Windows. Importante: el aprovisionador original en `docker/supply-recovery/provision.py` corresponde a 74 tablas/38 privilegios, no al estado posterior.
5. **R2:** regularización de requisiciones provisionales (fecha/método/referencia/evidencias), sin cambiar folio original, con auditoría, idempotencia y autorización. Código incorporado; backend GET/POST registrado.
6. **R3A:** crear solicitudes trazables de modificación y diferencias sin aplicarlas directamente. **R3B:** revisión por administrador distinto, rechazo o aplicación transaccional cuando no hay dependencias comerciales; control de versiones, snapshots, idempotencia, auditoría.
7. **R3C1:** propuesta y aplicación controlada de partidas nuevas; incluye migración para la restricción `ck_reqchangeitems_resolution`. La versión inicial de esa migración era errónea; **usar exclusivamente la versión INT02-HF2 incluida en el ZIP actual**. No rehacer con la antigua.
8. **R3C2:** evaluaciones de impacto y conciliación comercial registradas como historial; **no** emite ni modifica cotizaciones u OC. **R3C3:** constancias de ejecución/evidencia vinculada a documentos y revisión independiente; no suplanta autorización de proveedor/cliente.
9. **INT01:** las tres migraciones R3 ensayadas en MariaDB aislada: 74 → 77 tablas, PASS.
10. **INT02-HF2:** integración real HTTP + SQL temporal aprobada: **29/29 pruebas HTTP**, 77 tablas, 52 privilegios; creación/regularización RF1/R2, R3A, revisión independiente R3B, alta R3C1 y consultas R3C2/R3C3; sin cambios comerciales. **NO** se ensayaron escrituras de R3C2/R3C3 ni enmiendas reales de RFQ/cotizaciones/OC ni concurrencia completa.
11. **INT03-A:** comparación del código: **11/11 archivos PHP coinciden** con la versión aprobada. Había una migración R3C1 local anterior, después actualizada a HF2.
12. **INT03-B-HF4:** preflight real de MariaDB en PC original: 74 tablas originales, 38 permisos RF1, sin grants inesperados, PASS. Hubo varios fallos en scripts del verificador (PowerShell `H` alias, opción `--no-build` en compose run, stderr de Compose, comparación de listas ordenadas); fueron problemas de herramientas, no pérdidas de negocio.
13. **INT03 operación local (8/9 nov. 2026):** respaldo SQL + restauración de ensayo PASS; migraciones aplicadas a DB existente (77 tablas) y privilegios ampliados a **52**; conservación de recuentos fuente reportada; no DML comercial. El instalador terminó `BLOCKED` en prueba HTTP anónima porque recreó `api` **omitiendo** los overlays `compose.supply-auth.yml` y `compose.supply-reqwrite.yml`. Se recreó **solamente** `supply-api-1` con overlays completos: contenedor `healthy`, `GET /api/v1/recovery/catalogs` sin sesión devuelve `401 NOT_AUTHENTICATED`. No repetir migraciones o el instalador INT03.
14. **Interfaz React (9 nov. 2026):** Dashboard cargaba datos (captura mostró 256 requisiciones, 11 clientes, 423 proveedores; no tratar esos números como garantía en otra PC). Vista Requisiciones permanecía en “Cargando datos de MariaDB...” aunque GET `/catalogs` y `/matrix` respondían 200. Causa corregida: en `src/views/recovery/RequisitionRecovery.jsx`, `componentDidMount(){this.alive=true;this.load();}`; React StrictMode había desactivado `alive` en un desmontaje simulado. **El ZIP actual ya incluye esta corrección y la pantalla carga.** Service Worker no fue la causa principal.
15. **Estado UI actual:** las seis tarjetas se ven, pero el aviso amarillo RF1 aún dice que Regularización, Categorías, Crear desde historial y Control de cambios no están migrados. Corresponde **INT03-D: conectar React con los endpoints reales**, comenzando por Regularización, luego Control de cambios, luego consultas comerciales restringidas.

## Seguridad, datos y límites INNEGOCIABLES

- Entorno local de desarrollo, no afirmar aprobación productiva. **No modificar expedientes históricos importados** salvo operación de negocio autorizada explícitamente y con auditabilidad. Las pruebas de escritura usan **requisiciones y usuarios sintéticos**.
- **Nunca ejecutar de nuevo** migraciones R3 en una DB que ya tiene 77 tablas ni ejecutar `Provision` RF1 38 sobre DB actual 77/52; su contrato está desactualizado. No eliminar/grant global/alterar datos para que pase un test.
- No ejecutar `docker compose down -v`, `docker volume rm/prune`, `docker system prune`, `docker rm` sobre servicios existentes, ni importar SQL sobre la DB comercial sin respaldo y autorización específica.
- No subir `.env`, contraseñas, dumps de clientes, secretos, documentos privados, cookies o tokens al repositorio ni al chat. Nunca mostrar credenciales en logs.
- Endpoints con autorización server-side, CSRF, permisos por rol/operación y alcance, idempotencia, concurrencia optimista, razones y auditoría. No reemplazarlo con validaciones frontend.
- R3B debe conservar independencia entre solicitante y revisor. R3C3 distingue solicitante, registrante de evidencia y revisor; para el flujo completo pueden necesitarse tres identidades autorizadas. No crear autoaprobación.
- R3C2/R3C3: las consultas GET del expediente pasaron en INT02; **escrituras comerciales aún no validadas de extremo a extremo**. Mantener bloqueadas operaciones de emisión, autorización o enmienda real de RFQ, cotizaciones y OC. No presentar evidencia verificada como confirmación externa.
- **Excepción autorizada (Cotizaciones Fase 1, 3 dic 2026):** el usuario autorizó y quedaron validadas de extremo a extremo (datos sintéticos) la emisión del PDF oficial (tarjeta 7), el registro del envío y la decisión del cliente (tarjeta 9), **solo** para cotizaciones creadas en SupplyFlow (`calculation_version='sf-cq-v1'`, sin `imported_at`/`legacy_id`) y su revisión vigente; las importadas siguen de consulta. Requiere la cuenta `quotewrite` con **125** permisos (40 tabla + 85 columna; guía `docs/cotizaciones/ENTREGA_CLIENTE.md`). SupplyFlow no envía correos: solo registra el envío. **Siguen bloqueadas:** selección preliminar (tarjeta 5, Fase 3 con migración C2 autorizada una sola vez), adjudicación definitiva (tarjeta 10, Fase 2, condicionada a la aprobación del cliente), OC y enmiendas reales de RFQ/cotizaciones/OC.
- **Excepción autorizada (Órdenes de Compra, 7 dic 2026):** el usuario autorizó «Habilita el guardado de la solicitud de modificación en la BD». **Solo** el registro de la solicitud de modificación de OC (pendiente, folio MOD-AAAA-NNNN; tarjetas 2 y 4), con la cuenta `powrite`, sin INSERT ni UPDATE en `purchase_orders` (guía `docs/ordenes-compra/SOLICITUD_MODIFICACION.md`). La OC no cambia. **Ampliación (8 dic 2026):** el usuario autorizó guardar la firma «Compró / Comprador» de la tarjeta 6: un Master Admin la registra a nombre del comprador asignado (con confirmación; imagen PNG privada + `signature_evidence` con huella del contenido) y **no se reemplaza** una firma de comprador existente, incluida la importada; `powrite` pasa a **19** permisos (+SELECT `files`/`purchase_order_items`/`signature_evidence`, +INSERT `files`/`signature_evidence`; guía `docs/ordenes-compra/FIRMA_COMPRADOR.md`). **Ampliación (firmas Preparó y Autorizó):** el usuario autorizó guardar también «Preparó» y «Autorizó» de la tarjeta 6 **solo como evidencia** (la OC y su estatus no cambian), con las mismas reglas (Master Admin a nombre de la persona asignada en la OC, confirmación por firma, no se reemplaza una existente, incluidas las importadas «prepared»/«approver»); «Autorizó» solo en una OC cuya autorización ya está otorgada y nunca si la misma persona preparó y autoriza; mismos **19** permisos, sin migraciones. **Siguen bloqueados:** aprobar o rechazar solicitudes, MODIFICAR OC (Rev. N), reemplazar o borrar firmas, editar, eliminar, emitir y autorizar OC (la firma «Autorizó» no autoriza la OC).
- **Excepción autorizada (Recepción y Entrega, 8 dic 2026):** el usuario autorizó habilitar el guardado de registros e imágenes de Recepción y Entrega (frontend y backend). **Solo** se habilitan dos registros. El primero es la recepción **por partida** de una OC vigente y autorizada (tarjeta 1): recibido, rechazado y nota por partida, calidad, documentación y hasta 8 fotografías JPG en el almacenamiento privado. Se rechaza en una OC con recepciones históricas por % sin partidas. El segundo es el formato de entrega **firmado y bloqueado** (tarjeta 2): dos firmas PNG distintas con `signature_evidence` y huella `sf-delivery-v1`, partidas sin exceder el saldo y fotografías. Ambos usan la cuenta `receptionwrite` con **30** permisos (17 SELECT, 12 INSERT, UPDATE solo `idempotency_keys`; sin columna ni DELETE; sin migraciones; guía `docs/recepcion/GUARDADO_RECEPCION_ENTREGA.md`). **La OC no cambia** (sin INSERT/UPDATE en `purchase_orders`/`purchase_order_items`); el avance se calcula con las recepciones. **Siguen bloqueados:** editar, cancelar o eliminar recepciones/entregas guardadas, modificar firmas o la aceptación de una entrega firmada, cerrar o modificar la OC. Las firmas de entrega no son constancia NOM-151.
- **Excepción autorizada (Factura, 8 dic 2026):** el usuario autorizó que Factura «en vez de ser modo consulta, guarde ya en la BD» (frontend y backend). **Solo** facturas creadas en SupplyFlow (`calculation_version='sf-inv-v1'`): registrar (POST multipart con XML/PDF/imagen ≤ 8 MB en el almacenamiento privado; una transacción en `invoices`, `invoice_purchase_orders`, `files`, `entity_files`, eventos y bitácora), editar (PUT con If-Match; un archivo nuevo crea otra revisión), cancelar con motivo (PATCH) y eliminar **lógicamente** (DELETE → `business_entities.archived_at`; no se borra ninguna fila y el número queda libre), además de abrir su archivo privado (GET `/file`). Cuenta `invoicewrite` con **43** permisos (23 tabla + 20 columna; sin DELETE; sin migraciones; guía `docs/facturas/GUARDADO_FACTURAS.md`). Las facturas **importadas** siguen de consulta (409 IMPORTED_READ_ONLY). ****Ampliación (9 dic 2026):** el usuario autorizó «Permite facturar aunque no esté recibida al 100 %» con el mínimo de **al menos una entrega aceptada por el cliente** (sin ninguna, 409 `REQUISITION_NOT_READY`); la factura con la etapa 6 incompleta queda marcada «recepción parcial» en el historial, el evento y la bitácora (`reception.scope`), sin migraciones ni permisos nuevos (43). «Lista para facturar» (100 % y aceptada) no cambia en Control de facturación, Flujo del Proceso ni cierre. Siguen bloqueados:** revertir cancelaciones o eliminaciones, eliminar facturas pagadas o con acuse, registrar pagos/conciliación y acuses del cliente; SupplyFlow no valida la factura ante el SAT.
- **Excepción autorizada (Usuarios y roles, 9 dic 2026):** el usuario autorizó «habilitando la autorización con un endpoint de escritura para credenciales, rol, permisos y fotografía, para que guarde el registro en la BD». «Guardar usuario» (tarjeta Usuarios) **da de alta y actualiza** usuarios en MariaDB: ficha (`people`), credencial (`users`; la contraseña que escribe el Master Admin es **siempre la definitiva** desde el 11 dic 2026 —autorizado por el usuario: «solo guarda una contraseña temporal… ni para iniciar sesión» y «que el usuario entre ya con la contraseña definitiva, sin usar una temporalmente»—: Argon2id `local_validated`, sin vencimiento, la persona entra con ella de inmediato; **sin restricciones de complejidad** desde el 11 dic 2026 —autorizado por el usuario: «quítale las restricciones al crear una contraseña»—, en la ficha y en el cambio de contraseña: sin mínimo, sin exigir letras y números y puede contener el usuario; solo no vacía, ≤ 128 bytes, sin caracteres de control y, al cambiarla, distinta de la actual (`422 INVALID_USER`/`WEAK_PASSWORD`); la ficha ya no ofrece contraseña temporal y `password_mode` solo acepta `permanent` (ausente = definitiva; `temporary` → `422 INVALID_USER`); quien ya tenía una temporal pendiente (`reset_required`) la cambia al entrar o el Master Admin le escribe una definitiva en la ficha), rol (`user_roles`), permisos por documento y funciones declaradas como excepciones en `user_permissions` (catálogo `permissions` limitado a 9 códigos fijos) y fotografía privada (`files` `supplyflow_user_photo_v1`, ≤ 2 MB PNG/JPEG/WebP; matriz y barra lateral). `POST /api/v1/users[/{id}]` multipart con sesión Master Admin, CSRF, Idempotency-Key, If-Match y bitácora `users.create`/`users.update` (**guardado directo, 10 dic 2026**, autorizado por el usuario: «ese paso es innecesario»; sin panel de confirmación, la contraseña del administrador y el motivo son opcionales —si llega la contraseña se verifica— y sin motivo la bitácora registra uno automático; BLOQUEAR/ACTIVAR/ELIMINAR y roles siguen pidiendo motivo y contraseña); en la propia cuenta solo nombre, puesto, teléfono y foto; Master Admin nuevo exige confirmar persona distinta; se cierran sesiones al cambiar correo/rol/contraseña/acceso/estatus. Cuenta `useradmin` ampliada de 18 a **38** permisos (21 tabla + 17 columna; sin DELETE en `users`/`people`/`files`; sin migraciones; se aplica re-ejecutando `useradmin-db-tools provision` UNA vez; guía `docs/usuarios/ALTA_USUARIOS.md`). **Ampliación (10 dic 2026):** el usuario autorizó «Habilita BLOQUEAR, ACTIVAR y ELIMINAR en la matriz de usuarios»: `POST /api/v1/users/{id}/status` (JSON, motivo, reautenticación, CSRF, If-Match, Idempotency-Key por usuario, bitácora `users.block`/`users.activate`/`users.delete`). BLOQUEAR cierra sesiones; ACTIVAR reactiva a la persona; ELIMINAR es **lógico** (`status_code='deleted'`, sin acceso, contraseña, roles ni excepciones; correo liberado vía `normalized_login_email='deleted:<id>'`; nada se borra de `users`/`people`/`files`) y solo **sin historial**, comprobado con la cuenta API en todas las llaves foráneas hacia `users`/`people` (`409 USER_HAS_HISTORY` con el detalle). Nunca sobre la propia cuenta ni el último Master Admin. Mismos **38** permisos, sin migraciones (guía `docs/usuarios/BLOQUEAR_ACTIVAR_ELIMINAR.md`). **Ampliación (roles, 10 dic 2026):** el usuario autorizó «Habilita guardar, editar y eliminar roles»: `POST /api/v1/roles` (alta, código derivado del nombre e inmutable), `POST /api/v1/roles/{code}` (edición con If-Match = huella de nombre/descripción/códigos) y `DELETE /api/v1/roles/{code}` (JSON con nombre exacto), todas con sesión Master Admin, CSRF, reautenticación, motivo, Idempotency-Key y bitácora `roles.create`/`roles.update`/`roles.delete`. La configuración (19 secciones y las casillas de edición y de administración de usuarios) se guarda como permisos `section.<clave>`, `role.edit_records` y `role.manage_users` en `role_permissions` sin migración; los demás códigos del rol se conservan. Un rol del sistema conserva su nombre; Master Admin conserva edición, administración y la sección Usuarios y roles. Eliminar es **físico** en `roles`/`role_permissions` y solo para roles que no son del sistema, no son importados (`legacy_id`) y no tienen usuarios (`409 SYSTEM_ROLE`/`ROLE_IMPORTED`/`ROLE_IN_USE`). Cuenta `useradmin` de 38 a **44** (+INSERT/DELETE `roles` y `role_permissions`, +UPDATE `roles.name`/`roles.description`; 25 tabla + 19 columna; re-ejecutar `provision` UNA vez; guía `docs/usuarios/ROLES.md`). **Ampliación (empresa / contratista, 10 dic 2026):** el usuario autorizó la migración **U1** («Autorizo U1»): la ficha asigna a cada persona una empresa registrada en Contratista (`people.contractor_company_id` → `contractor_companies`; NULL = «uso general», personal del contratista activo = la organización) con el mismo «Guardar usuario» (campo `company` opcional: ausente/null = sin cambio, '' = uso general; solo lo cambia otro Master Admin; `422 COMPANY_UNKNOWN`/`COMPANY_INACTIVE`, `409 U1_MIGRATION_REQUIRED`/`COMPANY_ASSIGNMENT_UNAVAILABLE`; bitácora con antes/después). `GET /api/v1/users/companies` (catálogo y estado), `company` en `GET /api/v1/users`, «Personal / contactos» por empresa en Contratista y «Responsable de compras» de Gestión del Contratista sin las personas asignadas a otra empresa (`422 BUYER_UNAVAILABLE`). La empresa **no** cambia el contratista de los documentos ni los permisos. Cuenta `useradmin` de 44 a **46** **solo con U1 aplicada** (+SELECT `contractor_companies`, +UPDATE `people.contractor_company_id`; 26 tabla + 20 columna; re-ejecutar `provision` UNA vez tras U1; guía `docs/usuarios/EMPRESA_CONTRATISTA.md`). **Ampliación (U2, 10 dic 2026):** el usuario eligió la migración **U2** («Migración U2 (Recomendado)») para que la organización de la sesión (contratista activo, «GRUPO GEREZ») sea una opción propia y no el sufijo de «uso general»: `people.contractor_is_organization` (1 = la organización; 0 y sin empresa = «Sin empresa específica / uso general»; CHECK `ck_people_contractor_assignment` impide organización y empresa a la vez). La ficha envía en `company` el `public_id` de la organización (leído con la cuenta API; `useradmin` no lee `organizations`); `409 U2_MIGRATION_REQUIRED` sin U2; `organization_option` en `GET /api/v1/users/companies`; `company.kind` `organization`/`company`. Con U2, «Personal / contactos» de la organización lista solo a sus asignados y su responsable (`general_use` cuenta el resto) y «Responsable de compras» acepta organización y uso general. Nadie queda asignado a la organización al aplicar U2. Cuenta `useradmin` de 46 a **47** **solo con U2** (+UPDATE `people.contractor_is_organization`; 26 tabla + 21 columna; re-ejecutar `provision` UNA vez tras U2). **Ampliación (permisos por rol, 11 dic 2026):** el usuario eligió «Ver y guardar en sus secciones»: el servidor **aplica** la configuración de cada rol en todos los módulos (`ModuleAccess`; `user.access` en `/auth/me` y en el login): `section.<clave>` permite consultar esa sección y, con `role.edit_records` («Puede editar registros»), guardar en ella las escrituras ya autorizadas (requisiciones, cotizaciones, OC, recepción, factura, servicios, gestión y catálogos); fuera de sus secciones `403 FORBIDDEN`; un rol **sin configuración** conserva el comportamiento anterior (respaldo elegido por el usuario: «Sí, con respaldo»): ve el menú completo con un aviso y los módulos le responden `403`; Master Admin conserva todo. **Siguen siendo solo de Master Admin:** las escrituras de Usuarios y roles (`role.manage_users` se registra sin efecto), las firmas «Compró/Preparó/Autorizó» de la OC, la decisión R3B, la revisión de constancias R3C3 y el control interno de la cotización al cliente (validar comprador, revisar, autorizar, devolver). El menú de React muestra solo las secciones del rol (`src/roleAccess.mjs`). Sin migraciones ni permisos SQL (la cuenta de sesiones ya leía `role_permissions`); `roles/write-status` → `permissions_enforced: true`, `users/write-status` → `role_sections_enforced: true` (guía `docs/usuarios/PERMISOS_POR_ROL.md`). **Roles del sistema original (11 dic 2026):** con las capturas del sistema original («Para los roles solo cuenta con estos y sus permisos depende de cada uno») los roles son **Administrador** (19 secciones, edita y administra), **Compras** (17 secciones sin Usuarios y roles ni Configuración; edita), **Operaciones** (Inicio y Dashboard, Flujo, Clientes, Solicitud / Requisición, Gestión del Contratista, Recepción y Entrega, Factura, Servicios Operativos, Matriz General, Reportes y Ayuda; edita) y **Consulta** (17 secciones; solo consulta); se configuran a mano con «Editar» en la tarjeta 3 (en la base del usuario ya existen como roles importados `legacy_role_admin`/`_compras`/`_operaciones`/`_consulta`; «Master Admin» conserva su nombre). El panel y los endpoints `roles/standard` («Aplicar los 4 roles del diseño original», commit `e63deeb`) **se quitaron** a petición del usuario («Quitar el panel»: chocaba con el «Administrador» importado de 7 usuarios); no volver a crearlos sin que lo pida (guía `docs/usuarios/PERMISOS_POR_ROL.md`). **Siguen bloqueados:** restaurar un usuario eliminado y la **aplicación** de los permisos por documento y funciones declaradas de cada usuario (`user_permissions`; se registran, `permissions_enforced: false` en `users/write-status`).
- Conservar formato/flujo del Google Apps Script como referencia; si sus fuentes originales no están presentes, pedir el material necesario para validar reglas complejas, no inventarlas.
- Si el nuevo equipo usa una DB restaurada, contrastar integridad, permisos, versión, usuarios y documentos antes de activar escrituras.

## Próximo trabajo concreto: INT03-D1 — React Regularización

1. Leer `src/views/recovery/RequisitionRecovery.jsx`, `src/views/recovery/api.js`, `src/apiAuth.js`, y controladores/inputs/repositorios R2 del backend; derivar contratos reales HTTP (no inferir payloads).
2. Integrar la tarjeta **Sin requisición / Regularización** con lista/selección de expedientes provisionales, consulta del estado y evidencia autorizada, formulario de regularización, validación de datos, control de versión, CSRF e idempotencia. Respetar privacidad de evidencias/documentos.
3. Usar interfaces existentes, español, estilos actuales, diseño responsive y estados Loading/Empty/Error/Unauthorized/Success; no romper las otras cinco tarjetas ni el arreglo `alive` de React StrictMode.
4. Integrar con los endpoints efectivos: `GET /api/v1/recovery/matrix`, `GET /api/v1/recovery/requisitions/{id}/regularization`, `POST /api/v1/recovery/requisitions/{id}/regularization`, `GET /api/v1/recovery/requisitions/{id}/regularization/document` (verificar contratos).
5. Probar UI con sesión autorizada y datos sintéticos; comprobar 401, 403, 409/versión, 422/validación, idempotencia y errores 5xx seguros según los contratos reales. No crear o alterar registros históricos.
6. Siguiente INT03-D2: React Control de cambios para R3A/R3B/R3C1 y Matriz, revisión independiente y nuevas partidas. INT03-D3: R3C2/R3C3 **consultas de solo lectura** inicialmente. Categorías y Crear desde historial siguen pendientes.
7. Entregar archivos modificados/diff, pruebas reales, criterios de aceptación y limitaciones; no declarar finalizado si solo se muestran tarjetas.

## Arranque en otra PC — advertencias de migración

**Este ZIP es solo código.** No incluye volumen `supply_supplyflow_db_data`, base de datos ya poblada, 52 grants, usuarios SQL, las cinco credenciales locales, documentos importados, directorio privado ni historial Git. Un respaldo previo a INT03 (p. ej., `C:\Dev\supply-docker-private\backups\int03-operation-a3d99df31736`) corresponde al estado **anterior** a la migración; no representa por sí mismo la BD final de 77 tablas/52 grants. Obtener/verificar un respaldo **posterior a INT03** para clonar el estado final, o restaurar un respaldo previo y migrar una única vez mediante procedimiento validado. NO mover el volumen Linux/MySQL crudo de un contenedor activo.

La variable `SUPPLYFLOW_LOCAL_PRIVATE_DIR` apunta a un directorio externo al proyecto con `secrets/mariadb-root.txt`, `secrets/api-db-password.txt`, `secrets/auth-db-password.txt`, `secrets/reqwrite-db-password.txt`, `secrets/recovery-db-password.txt`, además de `evidence/` e `imports/.../files` para los documentos. El overlay de recuperación tiene una ruta de importación con identificador fijo; comprobar que existe antes de iniciar. Restaurar/configurar secretos de forma segura fuera del ZIP. Si las contraseñas se regeneran, reconciliarlas con cuentas SQL; no asumir que un dump de `supplyflow_dev` incluye usuarios/grants almacenados en el esquema `mysql`.

### Traslado fiel automatizado (INT03, 9 nov. 2026)

Para restaurar un respaldo posterior a INT03 en una PC sin volumen de base usar `SupplyFlow-Restore-INT03.ps1` (`-Phase Inspect`, `Restore -Confirmar`, `Start`) y las herramientas `docker/supply-int03/` (perfil Compose `int03-tools`). `accounts.py` es el contrato vigente 77/52; **no** usar `auth_tool.py` ni `docker/supply-recovery/provision.py` sobre 77 tablas. El respaldo va en `SUPPLYFLOW_LOCAL_PRIVATE_DIR\backups\`, nunca en el proyecto (`.gitignore` ignora `/*.sql`). Los respaldos de phpMyAdmin 5.2.3 **omiten las 55 CHECK**: `restore.sh` las repone desde el DDL versionado y valida los datos; nunca restaurar uno de esos respaldos a mano sin ese paso. Guía: `docs/int03/INT03_ARRANQUE_Y_D1.md`.

**Migración opcional C1 (3 dic 2026, `contractor_companies`, alta de empresas contratistas):** se aplica UNA sola vez con
`docker/supply-c1/c1.py` (overlay `compose.supply-c1.yml`, perfil `c1-tools`: `inspect | apply | verify`; `apply` exige 77 tablas y
responde `ALREADY_APPLIED` si ya está). Con ella la base tiene **78 tablas / 260 llaves / 57 CHECK**; `accounts.py`, `restore.sh`,
`dump_inspect.py` y los aprovisionadores aceptan 77 o 78. Nunca crear filas en `organizations` para registrar empresas: es la raíz
de los datos de cada organización. Guía: `docs/contratista/ALTA_EMPRESAS.md`.

**Migración opcional FU1 (9 dic 2026, Factura: «UUID / Folio fiscal» sin límite):** autorizada por el usuario («cualquier caracter sin
tener un limite definido»); la aplica el usuario UNA sola vez en su PC, con respaldo previo, mediante `docker/supply-fu1/fu1.py`
(overlay `compose.supply-fu1.yml`, perfil `fu1-tools`: `inspect | apply | verify`; acepta 77 o 78 tablas; `ALREADY_APPLIED` si ya está).
Solo cambia `invoices.fiscal_uuid` de VARCHAR(64) ASCII a MEDIUMTEXT utf8mb4 (`utf8mb4_nopad_bin`): mismas tablas, llaves, CHECK,
índices, filas y permisos (verificado con huella byte a byte). El código funciona con y sin FU1: lee la capacidad real de la columna
(`write-status.fiscal_uuid`) y, sin FU1, responde `422 UUID_COLUMN_LIMIT` con la indicación de aplicarla. `restore.sh` reconoce un
respaldo con FU1. No requiere recrear la API. Guía: `docs/facturas/GUARDADO_FACTURAS.md`.

**Migración opcional U1 (10 dic 2026, Usuarios y roles: «Empresa / contratista» de cada persona):** autorizada por el usuario
(«Autorizo U1»); la aplica el usuario UNA sola vez en su PC, con respaldo previo, mediante `docker/supply-u1/u1.py` (overlay
`compose.supply-u1.yml`, perfil `u1-tools`: `inspect | apply | verify`; exige C1 y 78 tablas; `ALREADY_APPLIED` si ya está). Una sola
sentencia (`migrations/manual/U1_people_contractor_company.sql`): columna `people.contractor_company_id BIGINT UNSIGNED NULL` + índice +
llave compuesta `(contractor_company_id, organization_id)` → `contractor_companies (id, organization_id)` RESTRICT. Resultado **78 tablas /
261 llaves / 57 CHECK**; mismas filas (huella de las 11 columnas de `people`), CHECK y permisos; todos quedan en «uso general» (NULL).
`accounts.py`, `restore.sh` y `dump_inspect.py` aceptan 78/261/57 (U1 sin C1 es error). El código funciona con y sin U1 (sin U1 la
ficha bloquea el select y explica). Después, `useradmin-db-tools provision` una vez (44 → 46). No requiere recrear la API. Guía:
`docs/usuarios/EMPRESA_CONTRATISTA.md`.

**Migración opcional U2 (10 dic 2026, Usuarios y roles: la organización —contratista activo, «GRUPO GEREZ»— como opción propia de
«Empresa / contratista»):** autorizada por el usuario («Migración U2 (Recomendado)»); la aplica el usuario UNA sola vez en su PC, con
respaldo previo, mediante `docker/supply-u2/u2.py` (overlay `compose.supply-u2.yml`, perfil `u2-tools`: `inspect | apply | verify`;
exige U1 y 78 tablas; `ALREADY_APPLIED` si ya está). Una sola sentencia (`migrations/manual/U2_people_contractor_organization.sql`):
columna `people.contractor_is_organization BOOLEAN NOT NULL DEFAULT FALSE` + CHECK `ck_people_contractor_assignment`. Resultado **78
tablas / 261 llaves / 58 CHECK**; mismas filas (huella de las 12 columnas previas de `people`), llaves, índices y permisos; todas las
personas quedan en 0 («uso general»). `accounts.py`, `restore.sh` y `dump_inspect.py` aceptan 78/261/58 (U2 sin U1 es error). El código
funciona con y sin U2 (sin U2 la opción de la organización aparece bloqueada «requiere U2»). Después, `useradmin-db-tools provision`
una vez (46 → 47); o todo junto con `SupplyFlow-Activate-U2.ps1` (`Inspect` solo lee; `Apply -Confirmar` respalda, aplica U2 y amplía `useradmin`, sin repetir lo ya hecho). No requiere recrear la API. Guía: `docs/usuarios/EMPRESA_CONTRATISTA.md`.

### Precondiciones en Windows

- Docker Desktop con motor **Linux**, WSL2 configurado y Compose moderno compatible con `!override` (el proyecto exige al menos Compose 2.24.4). No se requiere Node o PHP de Windows: las aplicaciones se ejecutan en contenedores.
- Extraer el directorio interno `supply/` como `C:\Dev\supply`; no copiar solo el YAML de inicio.
- Preparar **antes de iniciar** directorio privado, credenciales, DB restaurada o bootstrap controlado sobre DB vacía, permisos SQL correctos y archivos históricos si se necesitan. Si solo se quiere inspección de código, no levantar servicios todavía.

### Comprobación y arranque con overlays correctos (PowerShell)

Ejecutar **solo después** de que el administrador/Claude haya comprobado y preparado secretos, datos y permisos de la NUEVA PC:

```powershell
$root = 'C:\Dev\supply'
$env:SUPPLYFLOW_LOCAL_PRIVATE_DIR = 'C:\Dev\supply-docker-private'
$files = @(
  'docker-compose.yml',
  'compose.supply-db.yml',
  'compose.supply-dev.yml',
  'compose.supply-auth.yml',
  'compose.supply-reqwrite.yml',
  'compose.supply-recovery.yml',
  'compose.supply-dbadmin.yml'
)
# Guardado de Clientes, Proveedores, Suministros y Categorías (cuenta catalogwrite): incluir su overlay SIEMPRE que exista
# su secreto; si se omite, la API arranca sin esa cuenta y esas pantallas no guardan (avisan al abrir la ficha).
if (Test-Path -LiteralPath (Join-Path $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR 'secrets\catalogwrite-db-password.txt') -PathType Leaf) {
  $files += 'compose.supply-catalogwrite.yml'
}
# Usuarios y roles (cuenta useradmin: segundo Master Admin, cambio de contraseña, alta/actualización de usuarios con credencial definitiva, rol, permisos y fotografía, bloquear/activar/eliminar desde la matriz, guardar/editar/eliminar roles y, con las migraciones U1/U2, la empresa / contratista de cada persona — 44 permisos, 46 con U1, 47 con U2): igual, solo si existe su secreto.
if (Test-Path -LiteralPath (Join-Path $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR 'secrets\useradmin-db-password.txt') -PathType Leaf) {
  $files += 'compose.supply-useradmin.yml'
}
# Gestión del Contratista (cuenta mgmtwrite: validación interna y estrategia/lotificación): igual, solo si existe su secreto.
if (Test-Path -LiteralPath (Join-Path $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR 'secrets\mgmtwrite-db-password.txt') -PathType Leaf) {
  $files += 'compose.supply-mgmtwrite.yml'
}
# Cotizaciones (cuenta quotewrite: registro de RFQ, tarjetas 2-3; cotización del proveedor, tarjeta 4; borrador de la cotización al cliente, tarjeta 6; su control interno, tarjetas 8-9; PDF oficial, tarjeta 7, y envío/decisión del cliente, tarjeta 9 — 125 permisos): igual, solo si existe su secreto.
if (Test-Path -LiteralPath (Join-Path $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR 'secrets\quotewrite-db-password.txt') -PathType Leaf) {
  $files += 'compose.supply-quotewrite.yml'
}
# Servicios Operativos (cuenta servicewrite: requisición maestra de servicio y expediente en service_orders): igual, solo si existe su secreto.
if (Test-Path -LiteralPath (Join-Path $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR 'secrets\servicewrite-db-password.txt') -PathType Leaf) {
  $files += 'compose.supply-servicewrite.yml'
}
# Órdenes de Compra (cuenta powrite: registrar la solicitud de modificación de OC, pendiente, y las firmas «Compró», «Preparó» y «Autorizó» de la tarjeta 6 como evidencia; no modifica la OC — 19 permisos): igual, solo si existe su secreto.
if (Test-Path -LiteralPath (Join-Path $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR 'secrets\powrite-db-password.txt') -PathType Leaf) {
  $files += 'compose.supply-powrite.yml'
}
# Recepción y Entrega (cuenta receptionwrite: recepción por partida con fotografías y formato de entrega firmado; la OC no cambia — 30 permisos): igual, solo si existe su secreto.
if (Test-Path -LiteralPath (Join-Path $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR 'secrets\receptionwrite-db-password.txt') -PathType Leaf) {
  $files += 'compose.supply-receptionwrite.yml'
}
# Factura (cuenta invoicewrite: registrar con XML/PDF privado, editar, cancelar y eliminar lógicamente las facturas creadas en SupplyFlow; las importadas son de consulta — 43 permisos): igual, solo si existe su secreto.
if (Test-Path -LiteralPath (Join-Path $env:SUPPLYFLOW_LOCAL_PRIVATE_DIR 'secrets\invoicewrite-db-password.txt') -PathType Leaf) {
  $files += 'compose.supply-invoicewrite.yml'
}
$compose = @('compose','-p','supply','--project-directory',$root)
foreach ($file in $files) {
  $path = Join-Path $root $file
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Falta archivo: $path"
  }
  $compose += @('-f',$path)
}
& docker.exe @compose --profile dev config --quiet
if ($LASTEXITCODE -ne 0) { throw 'BLOCKED: Compose invalido o falta un montaje/secreto' }
# Solo una vez asegurados los prerrequisitos de datos y credenciales:
& docker.exe @compose --profile dev up -d --build db api frontend web
& docker.exe @compose --profile dev --profile db-admin up -d phpmyadmin
& docker.exe @compose ps -a
```

Comprobaciones no destructivas posteriores: `http://localhost:8080`, `http://localhost:8080/api/v1/health` (200), `http://localhost:8080/api/v1/ready` (200 si DB/sesión están listas), `http://localhost:8080/api/v1/recovery/catalogs` sin sesión debe devolver **401 NOT_AUTHENTICATED** (nunca 200). `http://localhost:8081` es opcional y de uso local. No usar un navegador público ni exponer puertos a 0.0.0.0 sin revisión.

**Si en la nueva PC no se cuenta con SQL/secretos/imports:** detenerse e informar que solo hay código fuente; no afirmar que la aplicación y los registros históricos se migraron. Preparar de forma separada un entorno sintético o una restauración verificada, según lo que quiera el usuario.

## Flujo recomendado para Claude Code

1. Antes de editar, confirmar qué archivos y versión están presentes, distinguir hechos observados del historial narrado, revisar `git status` si existe y crear un baseline/versionado seguro en la nueva copia; no reconstruir ni destruir repositorio previo.
2. Confirmar si se trabaja sobre PC original o PC nueva, si DB actual ya tiene 77 tablas/52 permisos y si secretos/datos están presentes. Nunca usar una rutina de instalación sobre la DB sin ese diagnóstico.
3. Implementar INT03-D1 en código con pruebas automatizadas, demostrar integración real, entregar diff y guía de QA; evitar otra secuencia de scripts de preflight sin aportar valor.
4. Antes de migrar o activar servicios sobre datos no sintéticos, explicar efectos y pedir aprobación puntual. Evitar comandos irreversibles y no deshabilitar controles de seguridad para hacer pasar pruebas.
