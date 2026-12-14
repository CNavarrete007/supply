# Usuarios y roles · Aplicación de los permisos por rol (11 dic 2026; roles predeterminados, 14 dic 2026)

## Para qué

El usuario reportó que, al entrar con una cuenta dada de alta en Usuarios y roles, aparecían avisos como «No tienes permisos
para consultar reportes» o «No se pudo leer el flujo del proceso. No tienes acceso a este módulo»: todos los módulos conectados
exigían el rol Master Admin y la configuración de «Roles y permisos» solo se registraba. Eligió la opción **«Ver y guardar en sus
secciones»**:

> Además, si el rol tiene «Puede editar registros», guarda en sus secciones (requisiciones, cotizaciones, OC, recepción, factura,
> catálogos). Firmas a nombre de otra persona, revisiones independientes y Usuarios y roles siguen siendo de Master Admin.

Desde este cambio **el servidor aplica la configuración de cada rol** (tarjeta 3 «Roles y permisos»):

| Configuración del rol | Efecto |
|---|---|
| Sección marcada (`section.<clave>` en `role_permissions`) | La persona **ve** esa sección en el menú y el servidor responde a sus consultas. Las demás secciones desaparecen del menú y responden `403 FORBIDDEN` si se llaman directo. |
| «Puede crear, editar, seleccionar, continuar y eliminar registros» (`role.edit_records`) | Además **guarda** en sus secciones (las mismas operaciones que ya estaban habilitadas para Master Admin, con sus reglas de negocio). Sin ella, la pantalla muestra «Modo consulta» y el servidor responde `403` «Tu rol solo consulta esta sección…». |
| «Puede administrar usuarios y roles» (`role.manage_users`) | Se registra, pero **no** da acceso a las escrituras de Usuarios y roles: siguen siendo solo de Master Admin. |
| **Compras**, **Operaciones** y **Consulta** del sistema original (`legacy_role_compras`, `legacy_role_operaciones`, `legacy_role_consulta`) sin configuración registrada | Usan **automáticamente** las casillas del sistema original (tabla «Configuración predeterminada», abajo), sin guardarlas. Si se guarda otra configuración con «Editar», la registrada sustituye a la predeterminada. |
| Otro rol **sin configuración registrada** | **Conserva el comportamiento anterior** (respaldo elegido por el usuario): ve el **menú completo** con el aviso «Tu rol aún no tiene secciones configuradas…» y los módulos le responden `403` con la indicación de configurarlo (como antes de este cambio, cuando todo era solo de Master Admin). |
| **Administrador** (`legacy_role_admin`) y **Master Admin** (`master_admin`) | Son **el mismo rol**: acceso total, sin depender de su configuración (las 19 secciones, guarda en todas y hace también las operaciones exclusivas de administrador, abajo). |

No hay migraciones ni permisos SQL nuevos: la cuenta de sesiones (`supplyflow_auth_local`) ya leía `role_permissions` y
`permissions`. Las cuentas de escritura de cada módulo no cambian. El cambio de un rol aplica **en la siguiente solicitud** de
quienes lo tienen (no hace falta cerrar sesión); el menú se actualiza al recargar la página.

## Historial de la decisión

1. 11 dic 2026: se aplicó la configuración en el servidor (commit `b28dd26`). Un rol sin configuración quedaba con el menú vacío.
2. El usuario reportó «al iniciar sesión con las nuevas credenciales ya no me deja visualizar nada» y pidió regresar: se revirtió
   (`3a7663e`).
3. El usuario compartió las capturas de los roles del sistema original («Para los roles solo cuenta con estos y sus permisos depende
   de cada uno») y eligió **«Renombrar y crear»** y **«Sí, con respaldo»**: se vuelve a aplicar la configuración, con el respaldo
   para roles sin configuración y la acción **«Aplicar los 4 roles del diseño original»** (commit `e63deeb`).
4. En la base del usuario ya existían los roles **importados** del sistema original («Administrador» `legacy_role_admin` con 7
   usuarios, «Compras», «Operaciones» y «Consulta»), así que el panel marcó conflicto al renombrar «Master Admin» a «Administrador».
   El usuario eligió **«Quitar el panel»**: se eliminaron el panel y los servicios `GET /api/v1/roles/standard` y
   `POST /api/v1/roles/standard/apply` (ya responden 404). Cada rol se configura a mano con **«Editar»** en la tarjeta 3, con la
   referencia de abajo. Se conservan la aplicación de permisos en el servidor y el respaldo para roles sin configuración.
5. 14 dic 2026: con las capturas de los cuatro formularios, el usuario pidió: «quiero que por default cada rol lo que es
   "Administrador" (Master Admin y Administrador vienen siendo lo mismo, asi que elimina del catálogo de roles "Master Admin"),
   "Compras", "Consulta", "Operaciones" […] que por default ya vayan marcadas las casillas para cada rol, sin necesidad de que el
   usuario las administre de manera manual». Desde entonces:
   - Los cuatro roles del sistema original tienen su **configuración predeterminada en el código** (por su código
     `legacy_role_*`, no por el nombre): no se escribe nada en MariaDB, no hay migración ni permisos SQL nuevos.
   - **Administrador = Master Admin**: `legacy_role_admin` tiene los mismos poderes que `master_admin` en el servidor (acceso total,
     Usuarios y roles, firmas a nombre de otra persona, R3B, R3C3, control interno de la cotización, lista de compradores y
     firmantes, regla de «último administrador activo» y de «persona distinta» al dar de alta otro administrador).
   - El catálogo de la tarjeta 3 y el selector de rol de la ficha **ya no muestran «Master Admin»** cuando existe
     «Administrador»; quien tenga `master_admin` aparece como «Administrador» en la matriz, la barra lateral y `/auth/me`. El rol
     `master_admin` no se borra ni se modifica en la base (sigue siendo el rol con el que se crea el primer administrador).

## Configuración predeterminada de los roles del sistema original

Las capturas del sistema original (11 y 14 dic 2026) definen cuatro roles. **Ya vienen marcados así**, sin configurarlos a mano:

| Rol | Descripción | Secciones | Puede crear, editar… | Administra usuarios y roles |
|---|---|---|---|---|
| **Administrador** | Acceso total al sistema, configuración, usuarios y roles. | Las 19 | Sí | Sí |
| **Compras** | Gestiona clientes, proveedores, cotizaciones, órdenes y seguimiento de compras. | Todas menos Usuarios y roles y Configuración (17) | Sí | No |
| **Operaciones** | Gestiona requisiciones, validación, recepción, entrega y trazabilidad operativa. | Inicio y Dashboard, Flujo del Proceso, Clientes, Solicitud / Requisición, Gestión del Contratista, Recepción y Entrega, Factura, Servicios Operativos, Matriz General, Reportes, Ayuda e Instructivo (11) | Sí | No |
| **Consulta** | Consulta información y reportes sin modificar registros. | Todas menos Usuarios y roles y Configuración (17) | No | No |

- La predeterminada se reconoce por el **código** del rol importado (`legacy_role_admin`, `legacy_role_compras`,
  `legacy_role_operaciones`, `legacy_role_consulta`), que en la base del usuario ya existen. Cambiar el nombre de un rol no cambia
  su predeterminada; un rol nuevo creado en SupplyFlow no tiene predeterminada (su código no puede ser uno de estos:
  `409 ROLE_CODE_TAKEN`).
- En la tarjeta 3, «Editar» abre cada rol **con sus casillas ya marcadas** y la nota «configuración predeterminada del sistema
  original: ya se aplica así, sin guardarla»; la tarjeta del rol muestra «Predeterminada». Si se cambian casillas y se pulsa
  «Guardar», la configuración queda **registrada** en `role_permissions` y sustituye a la predeterminada («N registradas»).
- **Administrador** no tiene casillas editables: son de solo lectura (todas marcadas) porque es el mismo rol que Master Admin; sí se
  pueden cambiar su nombre y su descripción. No se puede eliminar (`409 SYSTEM_ROLE`) y debe conservar edición, administración y
  la sección «Usuarios y roles» (`422 MASTER_ROLE_REQUIRED`).
- **Master Admin** (`master_admin`) ya no aparece aparte en el catálogo ni en el selector de la ficha cuando existe
  «Administrador»; sus usuarios se cuentan en la tarjeta de «Administrador». En una base sin el rol importado (instalación nueva)
  Master Admin se sigue mostrando con su nombre.

> **Importante en tu base:** las **7 personas** con el rol importado «Administrador» quedan con los poderes completos de Master
> Admin (alta y bloqueo de usuarios, roles, firmas a nombre de otra persona, revisión R3B y R3C3, control interno de la
> cotización). Revisa en la tarjeta 1 o 2 que todas deban tenerlos; a quien no, cámbiale el rol en su ficha.

## Siguen siendo solo de Administrador / Master Admin

Aunque el rol (Compras, Operaciones, Consulta u otro) tenga la sección y «Puede editar registros»:

- **Usuarios y roles**: alta y actualización de usuarios, contraseñas y accesos, BLOQUEAR / ACTIVAR / ELIMINAR, y guardar, editar o
  eliminar roles. Un rol con la sección «Usuarios y roles» solo **consulta** usuarios, roles, funciones, bitácora y fotografías.
- **Firmas de la OC** «Compró», «Preparó» y «Autorizó» (se registran a nombre de otra persona).
- **Revisión independiente** de solicitudes de cambio (R3B, `decision`) y **revisión de constancias** comerciales (R3C3).
- **Control interno de la cotización al cliente**: validar comprador, revisar, autorizar y devolver.

Las reglas de negocio no cambian: persona distinta entre solicitante y revisor, versión (If-Match), idempotencia, bitácora,
bloqueos de escrituras comerciales no autorizadas, etc.

## Qué abre cada sección

| Sección | Consulta (GET) | Guarda con «Puede editar registros» |
|---|---|---|
| Inicio y Dashboard | Indicadores, matriz de requisiciones, solicitudes de cambio, clientes | — |
| Flujo del Proceso | Flujo del proceso | — |
| Clientes | Catálogo y matriz de clientes, vista previa del Portal del Cliente | Alta y edición de clientes |
| Proveedores | Proveedores y suministros | Alta y edición de proveedores |
| Suministros de proveedores | Proveedores y suministros | Alta y edición de suministros; catálogo de categorías |
| Contratista | Empresas y personal | Datos de la empresa y alta de empresas contratistas |
| Solicitud / Requisición | Requisiciones (RF1/R2), borradores, historial, Control de cambios (consultas) | Crear y editar requisiciones y borradores, regularizar, crear desde historial, solicitar o retirar cambios (R3A), conciliación (R3C2) y constancia (R3C3); catálogo de categorías |
| Gestión del Contratista | Validaciones, estrategia y reglas | Validación interna y estrategia / lotificación |
| Cotizaciones y Comparativo | RFQ, cotizaciones, comparativo, adjudicaciones, revisiones | RFQ, cotización del proveedor, borrador de la cotización al cliente, PDF oficial, envío y decisión del cliente, solicitud de cambio |
| Órdenes de Compra | Órdenes, emisión, tareas, firmas y lista de usuarios (autorizador de la solicitud) | Solicitud de modificación de OC |
| Recepción y Entrega | Recepciones, entregas, cierre | Recepción por partida y formato de entrega firmado |
| Factura | Facturas, control y archivos | Registrar, editar, cancelar y eliminar (lógico) facturas creadas en SupplyFlow |
| Servicios Operativos | Matriz, expedientes y nueva solicitud | Requisición maestra de servicio y expediente |
| Matriz General | Matriz general y requisiciones | — |
| Reportes | Reportes, CSV, matriz | — |
| Usuarios y roles | Usuarios, roles, funciones, bitácora y fotografías | — (Administrador / Master Admin) |
| Configuración | Configuración, registro de correos y diagnóstico del guardado (`settings/write-status`) | Guardar las pestañas 1 a 5 (14 dic 2026, cuenta `settingswrite`; `docs/configuracion/GUARDADO_CONFIGURACION.md`) |
| Automatización con IA, Ayuda e Instructivo | (sin pantalla en el menú todavía) | — |
| Cualquier sección | Monedas, categorías y logotipos | — |

Implementación: `backend/app/Libraries/ModuleAccess.php` (cálculo y reglas; `ADMIN_ROLES` = `master_admin` y
`legacy_role_admin`), `RoleWriteInput::defaults()` / `effectiveCodes()` (configuración predeterminada y efectiva),
`SupplyAuthRepository::currentUser` (agrega `access`; `roleConfigCodes()` por rol; alias del nombre de Master Admin), los controladores de lectura (`readSections()`) y de escritura (`ROLE_SECTIONS` / `authorize('read'|'write'|'master')`).
`GET /api/v1/auth/me` y la respuesta de inicio de sesión incluyen `user.access` = `{master, sections, can_edit, can_manage_users,
configured, enforced: true}`. En React, `src/roleAccess.mjs` filtra el menú, abre la primera sección permitida, muestra «Modo
consulta» y traduce los `403` del servidor.

`GET /api/v1/roles` agrega a cada rol `admin`, `config_source` (`registered` | `default` | `none`), `default_config` y, en el
catálogo completo, `merged_into` (`legacy_role_admin` en `master_admin` cuando existe) y `display_name`.

`GET /api/v1/roles/write-status` responde `permissions_enforced: true`. `GET /api/v1/users/write-status` responde
`role_sections_enforced: true` y `permissions_enforced: false`, porque **los permisos por documento y las funciones declaradas de
cada usuario** (excepciones en `user_permissions`) siguen solo registrados.

## Qué hacer en tu PC

1. Actualizar el código (`git pull` en `C:\Dev\supply`) y recargar el navegador con **Ctrl+F5**. La API toma los archivos PHP sin
   recrear contenedores; no hay migraciones, ni permisos SQL nuevos, ni `provision`. Si la API no tomara el cambio (la tarjeta 3
   siguiera mostrando «Master Admin»), recrear **solo** `api` con **todos** los overlays (bloque de arranque de `CLAUDE.md`,
   `up -d api`).
2. Entrar como administrador → **Usuarios y roles → Roles y permisos (tarjeta 3)**: deben aparecer **4 roles** (Administrador,
   Compras, Consulta y Operaciones, más los que hayas creado), sin «Master Admin»; Compras, Operaciones y Consulta con
   «Predeterminada» y Administrador con «Acceso total». **No hace falta guardar nada.**
3. Revisar en la tarjeta 1 o 2 a las personas con rol «Administrador» (ahora con poderes completos) y asignar a cada persona su rol
   en la ficha de **Usuarios** («Guardar usuario»), si aún no lo tiene.
4. Pedir a cada persona que recargue la página: verá las secciones de su rol.

> Si un rol de los cuatro **ya tenía** una configuración guardada a mano, se usa esa (la registrada manda). Un rol creado en
> SupplyFlow sin configuración sigue viendo el menú completo y cada módulo le responde «sin acceso» con la indicación de
> configurarlo. Nadie se queda con la pantalla vacía.

## Pruebas (sandbox sintético)

| Prueba | Resultado |
|---|---|
| `tests/role_access_http_check.py` (HTTP, **escribe** 2 roles, 2 usuarios y 1 cliente sintéticos): `/auth/me` de Master Admin, rol sin configuración, consulta y edición; 10 lecturas permitidas (200) y 16 fuera de sus secciones (403); guardar sin edición → 403 «solo consulta»; fuera de sección → 403 «no tiene acceso»; fotografía ajena 403 y propia sin bloqueo; un cambio del rol aplica en la sesión abierta; con edición llega a la validación y da de alta un cliente sintético (201); OC/Factura fuera de sección, R3B, revisión R3C3, roles y usuarios siguen en 403; limpieza | 34/34 |
| `tests/frontend/role_access_ui_e2e.cjs` (navegador, **escribe**): menú de 18 pestañas para Master Admin y de 4 para el rol de consulta; abre la primera sección permitida sin avisos de 403; Reportes carga; «Modo consulta» en Clientes y desaparece al agregar «Puede editar registros»; sección no permitida por URL; **rol sin configuración con el menú completo (18 pestañas) y el aviso `role-unconfigured`** (respaldo); sin errores de JavaScript; limpieza | 15/15 |
| `tests/role_write_http_check.py` y `tests/frontend/role_write_ui_e2e.cjs` (roles: guardar, editar, eliminar) | 58/58 y 18/18 |
| `GET /api/v1/roles/standard` y `POST /api/v1/roles/standard/apply` (panel quitado) | 404 |
| `tests/role_defaults_http_check.py` (HTTP, **escribe** los 4 roles importados con `legacy_id` `qa-legacy-*` mediante `tests/tools/legacy_roles_seed.py`, usuarios sintéticos y los borra): código reservado 409; predeterminadas en `GET /roles`; `merged_into`/`display_name`; alias «Administrador» en `/auth/me` y `/users`; alta de un Administrador exige persona distinta; `/auth/me` de cada rol (19/17/11/17 secciones, edición y administración); lecturas permitidas y denegadas por rol; Consulta → 403 «solo consulta»; el usuario Administrador administra usuarios y roles, llega a R3B y aparece como comprador/firmante; una configuración registrada sustituye a la predeterminada; `MASTER_ROLE_REQUIRED` y `SYSTEM_ROLE` en Administrador; limpieza | 42/42 |
| `tests/frontend/role_defaults_ui_e2e.cjs` (navegador, **escribe** lo mismo y lo borra): matriz y barra lateral con «Administrador»; catálogo sin «Master Admin»; etiquetas «Acceso total»/«Predeterminada»; los 4 formularios «Editar» coinciden con las capturas; las casillas de Administrador no se desmarcan; guardar sin cambios no escribe; selector de la ficha sin «Master Admin»; menú de Operaciones con 11 secciones y sin aviso; sin errores de JavaScript | 24/24 |
| `tests/frontend/users_roles_ui_e2e.cjs` (solo lectura; Master Admin muestra sus **19** secciones de solo lectura; la tarjeta 3 ya no tiene el panel «Roles del diseño original») | 63/63 |
| Regresión de Usuarios y roles, cotizaciones y cambios tras el cambio de Administrador: `role_access_http_check` 34/34, `role_write_http_check` 58/58, `user_write_http_check` 81/81, `user_lifecycle_http_check` 42/42, `user_access_http_check` 34/34, `users_audit_http_check` 24/24, `user_company_http_check` 46/46, `useradmin_contract_check` 28/28, `quotes_http_check` 90/90, `purchase_orders_http_check` 44/44, `requisition_changes_http_check` 13/13, `r3b_contract_check` PASS, `role_write_ui_e2e` 18/18, `role_access_ui_e2e` 15/15 | PASS |
| `tests/frontend/role_access.test.mjs`, `users_roles_model.test.mjs`, `role_form.test.mjs` y demás unidades | 525/525 |
| Regresión completa (todas las pruebas HTTP, de navegador, unidades y compilación) comparada con la versión anterior | Sin fallas nuevas: las restantes fallan igual en la versión anterior o necesitan cuentas de escritura y semillas que el sandbox no tiene (`quotewrite`, `powrite`, `servicewrite`, `qa.admin.e`) |

## Limitaciones

- Los **permisos por documento** (elaborar / revisar / autorizar cotización u OC) y las **funciones declaradas** de cada usuario
  siguen registrados sin aplicarse.
- «Puede administrar usuarios y roles» se registra, pero en roles distintos de Administrador / Master Admin no da acceso a las
  escrituras de Usuarios y roles.
- La configuración predeterminada vive en el código (`RoleWriteInput::defaults()`): no aparece como filas en `role_permissions`
  hasta que alguien guarda el rol. `po_signature_roles_http_check` no se pudo ejecutar en el sandbox (no tiene la cuenta
  `powrite`); la lista de firmantes de la OC usa la misma regla de administrador que el resto.
- Dentro de una sección permitida, los botones de guardado siguen visibles en «Modo consulta»; el aviso lo explica y el servidor
  rechaza el guardado con un mensaje claro.
- «Automatización con IA» y «Ayuda e Instructivo» se registran, pero aún no tienen pantalla.
