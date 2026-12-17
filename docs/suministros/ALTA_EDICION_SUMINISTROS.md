# Suministros de proveedores · Registro y actualización reales (12 nov 2026)

## Qué se corrigió

La primera tarjeta ("Registro de suministro") solo consultaba: no había endpoint de escritura ni permisos sobre
`supplier_offerings`. Ahora es el formulario del diseño, **sin precios** (el precio solo existe en la cotización formal):

- **Proveedor\*** (todos los proveedores del catálogo, no solo los que ya tienen suministros) y **Producto, servicio o
  suministro\***. Con el proveedor elegido aparece "Editar uno de los N suministros registrados…" para cargar uno existente.
- **Tipo**: Producto, Servicio, Renta, Consumible, Refacción, Equipo, Almacenamiento, Herramienta (se guardan los códigos
  `product`, `service`, `rent`, `consumable`, `spare_part`, `equipment`, `storage`, `tool`, como la mayoría de los registros) y
  **Otro/agregar nuevo tipo** (campo para escribirlo; se guarda el texto). Un tipo histórico textual (p. ej. "Servicio")
  se conserva como "Valor histórico" mientras no se elija otro.
- **Categoría**: las 12 del diseño (Almacenamiento … Otros). Si coincide con una categoría activa de MariaDB se vincula;
  si no, se guarda como texto.
- Marca, Modelo / referencia, Descripción / alcance / especificación.
- **Tiempo de entrega** + **Unidad** (Días hábiles, Días naturales, Semanas, Meses), **Tipo de crédito** (Contado,
  Anticipo, Crédito, Contra entrega, Parcialidades, Consignación, **Otros**), **Días de crédito**, **Moneda** (MXN/USD/EUR),
  **Pedido mínimo**, **Vigencia de condiciones**, **Cobertura / lugar de entrega** (por omisión "Nacional"), **Estatus**
  (Activo `active`, Inactivo `inactive`, No disponible `unavailable` — los códigos existentes) y Observaciones comerciales.
- Botones: **💾 Guardar suministro**, **🪄 Limpiar** y **📋 Ver matriz**. Desde el 17 dic 2026 la ficha se guarda **solo al
  pulsar «Guardar suministro»** (con proveedor y nombre; sin guardado automático, a petición del usuario): cambiar de
  tarjeta conserva lo capturado y Limpiar, "Nuevo suministro", cargar otro suministro o salir de la sección con cambios sin
  guardar piden confirmar. La **Matriz** se actualiza al guardar (aviso del último guardado, "Mostrar en la matriz", fila resaltada) y el
  **Resumen comercial** también. "Nuevo suministro" de la matriz quedó habilitado (toma el proveedor filtrado).
- Un mismo proveedor no puede repetir el nombre de un suministro (409); en otro proveedor sí.

## Matriz (tarjeta 2) · 12 nov 2026

Diseño de la imagen de referencia: encabezado con **+ Nuevo suministro**; filtros **Todos los proveedores**, búsqueda
("Buscar producto, servicio, categoría, marca o modelo...") y **Todos los estatus** con opciones fijas (Activo, Inactivo,
No disponible). **Tarjetas por proveedor** (Todos los proveedores / Vista general con avatar "TOD" y "Abrir todos"; una por
proveedor con avatar de iniciales, "Proveedor · número", Registros / Activos / Otros y "Abrir proveedor →"). La **tabla se
abre** desde una tarjeta, el selector de proveedor, la búsqueda o el filtro de estatus, con barra de título, "N registros
mostrados" y ✕ para cerrarla; el pie muestra "N suministros encontrados." y "Matriz optimizada".

Correcciones: el filtro **Activo** ahora incluye el sinónimo histórico `available`, igual que el conteo "Activos" de las
tarjetas (antes un registro `available` contaba como activo en la tarjeta pero desaparecía al filtrar); el selector de
estatus ya no depende de los datos (no duplica "Activo"); los proveedores con el mismo nombre se distinguen por su número.

## Servidor

`POST /api/v1/catalogs/supplier-offerings`, `PUT /api/v1/catalogs/supplier-offerings/{id}` y el detalle
`GET /api/v1/catalogs/supplier-offerings/{id}` (la lista añade `version`). Mismos controles que Clientes y Proveedores
(Master Admin, CSRF, Idempotency-Key, transacción, `audit_events` `offering.create` / `offering.update`, con el proveedor
como sujeto y el identificador del suministro en el detalle). La tabla no tiene `row_version`: la **versión** es
`updated_at` en microsegundos desde 2000-01-01 (independiente de la zona horaria; 1 si nunca se actualizó) y cada guardado
la incrementa; `If-Match` acepta hasta 16 dígitos. Se rechaza cualquier campo de precio. Clases `OfferingInput`,
`OfferingWriteRepository`, `OfferingWriteController`. Cuenta `supplyflow_catalogwrite_local`: **29** permisos.

## Corrección en el guardado automático compartido (clientes, proveedores y suministros) — histórico

> Desde el 17 dic 2026 ya no hay guardado automático: la ficha solo se guarda con su botón y nada se reintenta solo.

Si el servidor rechazaba un contenido (409/422; p. ej. número o nombre repetido), al elegir otro registro el formulario
intentaba guardarlo otra vez, recibía el mismo rechazo y no dejaba cambiar de registro. Ahora un contenido ya rechazado no
se reintenta ni bloquea la navegación; los fallos de red o del servidor siguen protegiendo lo capturado.

## Verificación con datos reales (24 nov 2026)

Se reconstruyó, para cada uno de los 24 suministros del respaldo del 9 nov, el envío que hace la pantalla al editarlo y se
validó con las reglas reales del servidor (`OfferingInput` y el repositorio). El análisis fue local y no se copiaron datos al
repositorio.

**Lo que pasa todo.** Nombre, tipo, descripción, cobertura, notas, vigencia, unidad, crédito y estatus. Los valores históricos se
aceptan porque coinciden con el catálogo o con el valor ya guardado.

**Moneda** (corregido con Proveedores). La base solo tiene MXN y USD. Ahora el selector ofrece solo las monedas dadas de alta, y
una moneda inexistente responde 422 en el campo «Moneda».

**Nombres repetidos importados** (corregido). Un proveedor tiene 3 suministros importados con nombre idéntico:
- **Antes:** al editar cualquiera que no fuera «la primera coincidencia», el servidor respondía 409 `DUPLICATE_OFFERING` («Este
  proveedor ya tiene registrado ese producto…») aunque no se cambiara el nombre.
- **Ahora:** la búsqueda excluye el propio registro, y un suministro que conserva su proveedor y su nombre se puede editar.
- **Sigue rechazándose:** crear uno nuevo con un nombre ocupado o renombrar uno hacia él.
- **Los duplicados no se fusionan ni se borran.** Si se quieren unificar, es una decisión de negocio, con autorización.

## Pruebas (sandbox sintético)

| Prueba | Resultado |
|---|---|
| `tests/frontend/supplies_form.test.mjs` | 4/4 |
| `tests/offerings_write_http_check.py` (**solo base desechable**; crea sus propios proveedores) | 30/30 |
| `tests/frontend/supplies_write_ui_e2e.cjs` (guardado solo con el botón; **solo base desechable**; crea su propio proveedor) | 40/40 |
| `tests/frontend/supplies_ui_e2e.cjs` (consulta, incluye la matriz del diseño) | 26/26 |
| `tests/supply_offerings_http_check.py` (incluye coherencia filtro Activo = tarjetas) | 16/16 |
