# Misión Campaña Kallpawasi

Aplicación web (HTML estático) para que el equipo de Selección de Acurio Restaurantes filtre, asigne y evalúe candidatos de forma colaborativa. Los datos viven en una base relacional de **Supabase** (proyecto `seleccion-kallpawasi`) y la app se despliega como sitio estático en **Render**.

## Qué hace

- Tabla con filtro y orden por cada columna (tipo Excel), búsqueda global e indicadores clicables.
- Edición en línea (desplegables y doble clic en texto), ficha completa por candidato e historial de cambios.
- Agregar, editar y eliminar candidatos con controles: validación de DNI/celular/correo, alerta de duplicados, confirmación al eliminar, bloqueo de edición simultánea (si otro reclutador cambió el registro, se recarga antes de sobrescribir).
- Pegado tipo Excel (`pegar.js`): Ctrl+V sobre una selección (un valor llena todas las celdas; un bloque se pega desde la primera celda), Supr para borrar y Ctrl+Z para deshacer. Valida desplegables y respeta columnas de solo lectura.
- Asignación masiva de reclutador y reparto equitativo.
- Configuración de columnas (nombre, tipo, visibilidad, ancho, orden, columnas nuevas) y de desplegables (agregar, renombrar, ordenar, eliminar opciones).
- Cambios en vivo entre usuarios (Supabase Realtime).
- Exportación a Excel (.xlsx): toda la base o solo lo filtrado, con hoja de resumen. También exporta la vista a CSV.
- Ingesta automática de nuevos postulantes desde Google Sheets (ver `google-apps-script/Code.gs`).
- **Importar Funnel** (`funnel.js`, menú del usuario): lee el Excel del Funnel en el navegador, cruza por DNI, correo y celular y actualiza Evaluación GH, Entrevista cliente, Motivo de descarte y Estatus Funnel con el registro más reciente de cada persona. No elimina candidatos. Opcionalmente renueva la lista de exclusión de nuevos postulantes.
- Pestaña **Programación de entrevistas** (`programacion.js`): tablero semanal lunes–domingo con los candidatos Aptos GH, arrastrar a cupos según la hoja "Horarios Entrevista" (almuerzo, no programar, ingreso, pastelería el miércoles, sábado solo lavador/cocina/empaque), bloqueo del cupo, opción de 2º candidato y agenda con Asistencia, Aptitud cliente y Motivo de descarte que se sincronizan con la tabla principal.

## Base de datos (Supabase)

| Tabla | Contenido |
|---|---|
| `candidatos` | Un registro por candidato. Columnas personalizadas en `extra` (jsonb). |
| `columnas` | Configuración de columnas visibles en la app. |
| `opciones` | Opciones de cada desplegable (FK a `columnas`). |
| `perfiles` | Reclutadores habilitados (vinculados a `auth.users`). |
| `historial` | Auditoría de altas, cambios y eliminaciones. |
| `funnel_excluidos` | Huellas (hash SHA-256) de DNI/correo/celular con Status Final Contratado o No Contratado en el Funnel 2026. No guarda los datos en claro. |
| `funnel_importaciones` | Registro de cada importación del Funnel. |
| `sync_log` | Registro de cada sincronización con Google Sheets. |
| `entrevistas` | Cupos programados (fecha, hora, orden 1/2) con asistencia, aptitud y motivo. Índices únicos bloquean el cupo y evitan programar dos veces al mismo candidato. |
| `dias_ingreso` | Días marcados con ingreso (la mañana queda bloqueada). |

Seguridad: RLS activo; solo usuarios presentes en `perfiles` pueden leer o escribir.

## Accesos

Cada reclutador activa su cuenta con un **código de un solo uso** y elige su propia contraseña ("Activa tu cuenta con un código" en la pantalla de ingreso). Desde *Menú › Accesos del equipo* cualquier reclutador puede generar un código nuevo para un colega (alta o contraseña olvidada).

## Despliegue

Sitio estático en Render: sin build, carpeta de publicación `.`.
