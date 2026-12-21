# Interfaz sin detalles técnicos (21 dic 2026)

Pedido del usuario: «mostrar detalles técnicos como MariaDB, SQL o endpoints no aporta valor al usuario final y resta
profesionalismo, asi que la mejor práctica no es borrar a ciegas todo componente que mencione "MariaDB", sino aplicar dos criterios
distintos: comentar únicamente los avisos informativos fijos que no hacen falta, y reescribir el texto en los mensajes de
confirmación (por ejemplo, cambiar «guardado en MariaDB» por «guardado correctamente») para que el usuario no se quede sin
respuesta al guardar.»

**Solo cambian textos.** No cambian la lógica, la seguridad, los permisos, las cargas útiles, los códigos de error (`error.code`),
los `data-testid`, las rutas, la base de datos ni las cuentas SQL. No hay migraciones ni activación: basta `git pull` y Ctrl+F5.
Los textos se cambiaron en español e inglés, en la pantalla y en los mensajes que envía el servidor (backend).

## Criterio 1 · Avisos fijos que no hacen falta: se comentan

Son textos que siempre aparecían y solo describían la implementación. Se **comentaron** en el código con la marca
`Aviso técnico oculto (21 dic 2026, pedido del usuario: sin detalles técnicos en la interfaz)`, sin borrarlos, para poder
recuperarlos si hiciera falta. Algunos ejemplos:

| Sección | Aviso comentado |
|---|---|
| Inicio de sesión | Nota técnica del pie |
| Dashboard | Pastillas «MariaDB» y «R3 · MariaDB» |
| Requisiciones | Banner «RF1 · Desarrollo local…» (`.rf1-pilot`) |
| Cotizaciones | Pastilla «Fuente: MariaDB» y la huella SHA-256 de 5 documentos. La huella se sigue calculando, guardando y comprobando en el servidor |
| Órdenes de compra, Recepción y Factura | Pastilla «Fuente: MariaDB» |
| Clientes, Proveedores, Suministros, Categorías y Contratista | Pastillas «Fuente», la nota técnica de seguridad de Clientes y el pie técnico de la matriz |
| Configuración | Pestaña 6: «MariaDB + Archivo JSON» y la nota de respaldo INT03. Además se quitaron la pastilla «Fuente: MariaDB» y la tarjeta «Implementación multiusuario». El archivo exportado ya no lleva la etiqueta técnica `source` |
| Usuarios y roles | Aviso técnico superior (`users-lock`) |

**Excepción.** Cuando un aviso fijo contenía una **regla de negocio**, no se comentó: se reescribió dejando solo la regla. Por
ejemplo:

- «la OC no cambia»;
- «solo sin historial; el número queda reservado»;
- «SupplyFlow no envía correos»;
- «las importadas son de consulta»;
- qué sigue bloqueado;
- «Hacia el cliente» sin costo interno ni margen;
- «no son constancia NOM-151».

## Criterio 2 · Confirmaciones, progreso y errores: se reescriben

El usuario **siempre** recibe una respuesta al guardar; solo cambia la redacción.

| Antes | Ahora |
|---|---|
| Consultando / Cargando datos de MariaDB… | Cargando… / Cargando información… |
| Guardando en MariaDB… | Guardando… |
| X registrada en MariaDB | X registrada correctamente |
| Guardado en MariaDB (Configuración) | Guardado correctamente: <pestaña>. |
| X eliminado de MariaDB | X eliminado correctamente |
| No fue posible consultar MariaDB | No fue posible cargar la información. Intenta de nuevo. |
| «Módulo pendiente de integración… MariaDB» | «Módulo en preparación: …» |
| Códigos de etapa (R3B, R3C2, R3C3) en títulos | Nombres de negocio: «Revisión independiente», «Evaluación de impacto / conciliación comercial», «Constancias de ejecución» |
| SHA-256 en Recepción, entrega y acuses de Factura | «Código de integridad» |

**Cuando el guardado no está disponible** (antes se pedía la cuenta, el overlay o el secreto, o se mostraba un error 503 del
servidor), ahora se ve uno de estos mensajes:

- Falta la cuenta en el equipo: «El guardado de <módulo> no está disponible en este equipo… contacta al administrador del
  sistema». El código sigue siendo `*_NOT_PROVISIONED`.
- La cuenta fue rechazada o le faltan permisos: «…no está disponible por un problema de configuración. Contacta al administrador
  del sistema».
- No se pudo comprobar: «No fue posible comprobar si el guardado está disponible…».
- Falló la conexión al guardar: «No fue posible guardar en este momento. Intenta de nuevo; no se guardó nada.»
- Falta una migración (C1, U1, U2, FU1): «Esta opción requiere una actualización del sistema. Contacta al administrador del
  sistema.» El código del error sigue indicando cuál falta (`U1_MIGRATION_REQUIRED`, `UUID_COLUMN_LIMIT`…).

**El diagnóstico técnico no se pierde.** Los códigos de error y `write-status` (`GET /api/v1/<módulo>/write-status`) siguen
diciendo la causa exacta, y las guías de activación (`docs/…`) siguen siendo la referencia para el administrador.

## Lo que se conservó a propósito

- **Términos de negocio:**
  - Master Admin / Administrador, bitácora, folio, versión o revisión de un documento;
  - OC, RFQ, «tarjeta N»;
  - «solo consulta», «sin historial», «Supply Base» / «sistema original» cuando explican una regla.
- **Datos que se muestran tal cual** porque son datos, no textos de la interfaz:
  - en la bitácora de Usuarios y roles, los códigos de acción (`users.update`…) y de permiso;
  - los estatus importados (`legacy_status`).
- **Mensajes técnicos internos que la pantalla nunca muestra:**
  - «Se requiere JSON.», `MULTIPART_REQUIRED` y el rechazo de CSRF;
  - los mensajes de `console.*`.
- **Comentarios del código y la documentación de `docs/`**, que sí pueden nombrar MariaDB, tablas y cuentas: están dirigidos
  al administrador.

## Prueba que evita que vuelvan

`tests/frontend/no_technical_text.test.mjs` revisa todo `src/` con el analizador de JavaScript del proyecto (`rolldown/parseAst`).
Los comentarios no se revisan. Revisa todos los textos visibles: texto JSX, plantillas y cadenas con espacios. Si alguno contiene
cualquiera de estos términos, la prueba falla:

- MariaDB, SQL, API, backend, endpoint;
- overlay / compose / `.yml`, «secreto», `.ps1`;
- CSRF, idempotencia / Idempotency-Key, If-Match, Argon2;
- nombres de cuentas y `supplyflow_*_local`;
- tablas internas;
- códigos de etapa (INT0x, RF1, R3x) y nombres de migraciones;
- Google Sheets / Apps Script;
- rutas `docs/`.

Al empezar había 744 textos con términos técnicos; ahora hay **0**. La segunda prueba del archivo comprueba que el detector
encuentra un texto técnico y que ignora los comentarios.

```bash
node --test tests/frontend/no_technical_text.test.mjs
```

Si en el futuro un texto nuevo necesita nombrar algo técnico, reescríbelo con lenguaje de negocio. Si es un aviso fijo que no
aporta al usuario, coméntalo con la misma marca.
