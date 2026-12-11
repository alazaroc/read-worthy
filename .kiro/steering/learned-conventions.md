---
inclusion: always
---

# Learned conventions

Reglas y correcciones aprendidas en este proyecto (migradas desde las lecciones globales de Kiro Crew el 2026-12-11).

<!-- lesson:lesson.b3228b8b76cd -->

- Para fuentes de datos externas (repo/URL del usuario) no leer la fuente SOLO al vuelo en cada uso sin validacion: guarda un SNAPSHOT al configurar, muestra al usuario lo que se extrajo (volcado no editable) para que valide antes de confiar, y ofrece un boton de refresco. El fetch al vuelo silencioso provoca fallos invisibles y perdida de usuarios.
  NOT: Leer el repo del perfil solo dentro del worker de scoring en cada analisis, sin validar al guardar, dejando al usuario a ciegas sobre si el token/fichero funcionan hasta que las recomendaciones salen mal.

<!-- lesson:lesson.58efb44811c9 -->

- Un campo de token/secreto YA guardado NUNCA debe mostrarse vacio: muestra un indicador tipo ●●●●●● 'Token guardado · Cambiar/Quitar' para que el usuario vea que no debe reintroducirlo. Y un estado tipo 'empty/no configurado' no debe mirar solo unos campos ignorando otras fuentes configuradas (repo+token): debe reflejar el estado real.
  NOT: Mostrar el campo de token vacio cuando ya hay uno guardado (confunde: el usuario cree que lo perdio) y mostrar 'Your profile is empty' cuando el usuario ya tiene repo privado + token configurados.

<!-- lesson:lesson.64ed3df36de9 -->

- Al leer contenido de una fuente externa que puede ser una página web (no solo un .md), limpia el HTML a texto legible (quitar script/style/head/tags, reutilizando el extractor readability/cheerio que ya exista) ANTES de guardarlo o pasárselo al LLM; nunca guardes HTML crudo como perfil/contexto, porque ensucia las peticiones y puede reventar límites de longitud del campo.
  NOT: Guardar el HTML crudo (<!doctype html><meta...>, ~50k chars) de playingaws.com/about como snapshot de perfil, metiendo caracteres de markup en todas las peticiones de scoring y superando el tope de 2000 chars de context (que además bloquea guardar otros campos).

<!-- lesson:lesson.4ad4252e4450 -->

- Cuando añadas un endpoint HTTP nuevo, declara la ruta también en el IaC/CDK (api-stack.ts), no solo en el handler; si no, API Gateway devuelve 404 aunque el código del handler exista, y un deploy forzado dirá 'no changes' en el stack del API porque realmente no hay nada nuevo que desplegar.
  NOT: Crear el handler de POST /profile/sync y dar por hecho que estaba desplegado, cuando faltaba route([M.POST],'/profile/sync',profileFn) en api-stack.ts → 404 en prod traducido a 'Could not reach the server'.

<!-- lesson:lesson.880b83b41e69 -->

- En las etiquetas de filtro de una UI, no reutilices los ESTADOS internos (REDUNDANT/OUTDATED/FRESH/REFERENCE) bajo un rótulo que el usuario leerá como categorías/temas; si existen temas reales del contenido (Topics), filtra y etiqueta por ellos. Un rótulo 'Tags' que en realidad lista estados confunde al usuario.
  NOT: Mostrar 'Tags: REDUNDANT/OUTDATED/FRESH/REFERENCE' como filtro cuando esos son estados de recomendación, no las categorías del artículo (que viven en Topics: AWS, Cloud Computing, IAM...).

<!-- lesson:lesson.9fda486a143d -->

- Si una app ya tiene una categoria/estado para 'no se pudo procesar' (ej. pestaña 'Couldn't analyze' que filtra por un flag degraded), un item fallido debe caer en ESA categoria, no forzarlo a un estado de recomendacion real (SKIP/SKIM). No inventes un parche de estado cuando ya existe el mecanismo correcto.
  NOT: Forzar state=SKIP en un documento degraded de knowledge-inbox-zero para que no saliera SKIM, cuando lo correcto era dejarlo sin estado y que la pestaña 'Couldn't analyze' (basada en el flag degraded) lo recoja, mostrando un pill 'Couldn't analyze' en el detalle.

<!-- lesson:lesson.4f6fec07cea9 -->

- Un contador/indicador de uso debe usar la MISMA medida y formato (ej. used/limit) en TODOS los sitios de la UI; no mezcles 'N characters' en un campo y 'used/2000' en otro. Si distintos campos tienen limites de naturaleza distinta, deriva un limite total comparable para poder mostrar el mismo formato en todos.
  NOT: Mostrar '824 characters' sin limite en los campos de lista y '626/2000' en el campo About de knowledge-inbox-zero, dos medidas diferentes en dos sitios, cuando Alejandro queria used/limit consistente en todas partes.

<!-- lesson:lesson.736f662323d9 -->

- Al derivar el estado inicial de un selector/toggle desde datos guardados, prioriza la señal POSITIVA explícita (ej. hay URL pública -> modo público) y no dejes que una señal residual (ej. un token guardado de antes, hasToken) fuerce el otro modo. Un flag heredado no debe sobreescribir una configuración que el usuario rellenó.
  NOT: Hacer setVisibility(profileRepoUrl || hasToken ? 'private' : 'public') en knowledge-inbox-zero, de modo que un token viejo guardado forzaba SIEMPRE el modo private aunque el usuario tuviese la URL publica rellena.

<!-- lesson:lesson.87284873d8ac -->

- Cuando un agregado/contador autoritativo (p.ej. COUNTS#<owner>) no incluye una categoria (fallidos/degradados), no cuentes esa categoria en el frontend filtrando la pagina cargada: con paginacion el numero es parcial y enganoso. Anade la categoria al contador autoritativo y manten el conteo en todos los puntos del ciclo de vida (crear, fallar, borrar, reanalizar single y bulk).
  NOT: La UI de read-worthy contaba 'Couldn't analyze' filtrando documents.filter(d=>d.degraded) sobre la primera pagina de 100 docs; con 219 docs mostraba 11 pero el retry reanalizaba 42 reales. Alejandro detecto la incoherencia.

<!-- lesson:lesson.d294ccaa8791 -->

- Para restaurar la posicion de scroll al volver a una lista (evitar el flash 'salta al top y luego salta a donde estabas'), usa useLayoutEffect (corre antes del paint) + history.scrollRestoration='manual' + un guard de restauracion unica, no requestAnimationFrame post-paint.
  NOT: LibraryPage restauraba el scroll con doble requestAnimationFrame despues de que la lista ya pintaba en el top, causando un salto visual al volver de un articulo; Alejandro lo describio como 'efecto visual danino para el usuario'.

<!-- lesson:lesson.9192af3657fe -->

- Cuando una vista filtra por batch/categoria en el cliente sobre una lista paginada (primeros 100 de N docs ordenados por documentId=hash, sin relacion con la fecha), los items nuevos pueden quedar fuera de la pagina y la vista sale vacia '(0)' aunque el dato exista. Comprueba primero en la BD que el dato existe y despues mueve el filtro al servidor con un indice (GSI) en vez de filtrar en el navegador. NOT: Culpar al import o al chip de estado; en read-worthy el import estaba bien (batch finished, 1 doc completed) y fallaba el filtrado cliente.

<!-- lesson:lesson.27d4f2e0c7a5 -->

- Cuando revelas una acción de swipe deslizando la tarjeta, pinta el fondo/acción en el lado que la tarjeta DESTAPA, no en el lado contrario: swipe a la izquierda destapa el borde derecho, swipe a la derecha destapa el borde izquierdo. Si el justify está al revés la acción queda bajo la tarjeta y no se ve.
  NOT: En read-worthy el swipe móvil no mostraba la acción porque el fondo usaba justify en el lado que la tarjeta tapaba; se corrigió invirtiendo el lado del fondo según la dirección del gesto.

<!-- lesson:lesson.5fe5a829e100 -->

- Al añadir un contador nuevo (p.ej. failed) a un agregado autoritativo que YA existe en producción (COUNTS#<owner>), no basta con mantenerlo hacia adelante: hay que recontar los datos antiguos la primera vez (de forma condicional, una vez por owner, sin pisar incrementos concurrentes), porque el agregado viejo no tiene el campo y el contador sale 0 aunque existan registros reales.
  NOT: El contador failed de read-worthy solo sumaba desde el despliegue; el COUNTS de prod no tenía el campo failed y el chip mostraba 'Couldn't analyze (0)' pese a haber 23 degradados reales en la BD.

<!-- lesson:lesson.8b84f95e2ba8 -->

- Cuando el usuario pida coherencia entre contadores pero también que un campo principal (ej. About en prosa) sea mayor que ítems de lista, no impongas el mismo tope a todos: sube el campo principal (About 2000→4000) y mantén el presupuesto real de cada tipo, usando la misma unidad de medida (usados/límite characters) en todos. El About es la señal principal, debe permitir más que un ítem de lista.
  NOT: Poner About en 2000 y listas en 10000, que invita a escribir poco justo donde más contexto aporta.

<!-- lesson:lesson.13b1352670d6 -->

- Antes de culpar a tu último cambio o pedir confirmación, diagnostica la causa raíz con los logs reales: varios síntomas aparentemente distintos (imagen no se genera, errores de ejecución) pueden ser el MISMO fallo (extract_failed deja el documento degraded sin imageUrl). Un prompt más largo que devuelve respuestas más largas puede truncarse por maxTokens y romper el parseo del JSON.
  NOT: Tratar 'ya no se ve la imagen' y 'hay errores de ejecución' como dos problemas separados cuando ambos vienen del mismo extract_failed.

<!-- lesson:lesson.3b9bb80d8ffc -->

- Cuando parseas la respuesta JSON de un LLM, haz el schema TOLERANTE: recorta arrays/strings a sus topes internos (son límites de la app) en vez de rechazar toda la extracción con zod too_big, y limpia el fence `json aunque el modelo lo deje SIN CERRAR (pasa cuando se trunca por maxTokens). Sube maxTokens para dar colchón y pide menos ítems en el prompt.
NOT: Rechazar la extracción entera con too_big o fallar el parseo porque el fence `json no tiene cierre, dejando el documento degraded.

<!-- lesson:lesson.b667e3881d25 -->

- Cuando el usuario reporta un límite que se recorta en silencio, unifica el valor en UNA sola constante compartida usada por las 3 capas (UI, schema de validación, cap de uso) y avisa explícitamente del truncado en vez de cortar callando; distingue un límite que es dato del usuario (nunca cortar sin avisar) de un límite interno de almacenamiento como nº de etiquetas que guardas de un documento (ahí recortar el excedente del modelo sí es correcto).
  NOT: Dejar UI del About en 4000, schema del context en 8000 y cap de scoring en 8000, de modo que el fichero importado se recorta a 8000 sin avisar al usuario.

<!-- lesson:lesson.ca193a7852e5 -->

- No cortes un summary/texto a un número fijo de caracteres a mitad de palabra; corta en el último límite de frase (punto/espacio) antes del tope.
  NOT: Recortar el summary a 497 chars + '…' a mitad de palabra.

<!-- lesson:lesson.92a9e6f45339 -->

- Cuando un high residual sea una dependencia que ya actualizaste (p.ej. zod@4.6.7 marcado como fix pero el audit lo sigue reportando), verifica TODOS los workspaces que la declaran: npm hoistea una sola copia a la raiz, asi que dejar un solo workspace en la version vieja (read-worthy tenia zod en shared/backend/mcp-server/frontend y mcp-server se quedo en ^3) mantiene node_modules/zod en 3.x y el high vivo. Fix: grep del rango viejo en */package.json + subir ese workspace tambien. --- NOT: read-worthy conservaba 1 high de zod porque mcp-server seguia en zod3 y el arbol resolvia zod@3.25.76 a la raiz.

<!-- lesson:lesson.261fc7e1e4ce -->

- Para la foto de perfil en el header de una app con login Google via Cognito, lee el claim 'picture' del ID token (payload['picture']) y muestrala en el boton del avatar con fallback a icono/inicial; no asumas que el AuthContext ya la expone.
  NOT: El boton de avatar de read-worthy mostraba siempre UserCircle generico ignorando la foto de Google porque el AuthContext no leia el claim picture.

<!-- lesson:lesson.c8dda7b31be1 -->

- Al proponer cómo conectar o autenticar una herramienta, comprobar antes el método de acceso real del usuario (Alejandro entra con Google, sin contraseña de app) y dar directamente el comando que le sirva.
  NOT: Dar un comando de kiz-login que pide contraseña a un usuario que solo entra con Google.

<!-- lesson:lesson.60ebe4e0b2ec -->

- No proponer ni implementar acciones automáticas agresivas sobre el contenido del usuario (archivado automático de SKIP, archivado masivo por antigüedad); los SKIP vienen de los filtros del sistema pero pueden interesarle. Archivar solo con aprobación explícita.
  NOT: Proponer archivar automáticamente los SKIP a los 30 días y un botón de archivar todo lo anterior a X días.
