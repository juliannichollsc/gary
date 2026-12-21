# GARY — plan de optimización de la caza (2026-12-16 →)

> Plan vivo del dueño. Cada ítem se marca `[x]` cuando está integrado **y verificado**: offline (tests/fixtures) y, si toca un
> sitio real, con su prueba en vivo. Candidate-agnostic: **ningún dato del usuario se escribe en el proyecto**. Todo lo del
> usuario vive en su RAG de NotebookLM y en archivos generados gitignorados (`config/easyapply-filter.json`, `data/*`,
> `output/*`, `<config dir>/gary/source-keys.json`).
> GARY es un proyecto **sin ánimo de lucro y no comercial**: solo fuentes gratuitas y uso personal de cada usuario.
> Convenciones: [`CLAUDE.md`](CLAUDE.md) / [`AGENTS.md`](AGENTS.md) · protocolo de cambios: skill `connections` §1.

Estados: `[x]` integrado y verificado · `[~]` integrado, falta la prueba en vivo · `[ ]` pendiente.

---

## 1. Recuperar volumen sin bloqueos (2026-12-16)

- [x] Gmail: 7 días, día por día, con ofertas de **cualquier sitio** y el texto de su tarjeta: `gmail-harvest --by-day --any-site`.
- [x] `offer-reader.mjs`: deduplica, pre-filtra por tarjeta sin peticiones y lee sin sesión en un contexto aislado. Aplica las puertas de cerrada, ≤7 días, stack y región.
- [x] LinkedIn **solo con sesión**: nunca se lee sin sesión (el 16-dic, sin sesión, dio HTTP 429). Las tarjetas que pasan el pre-filtro van a `reader-linkedin-pending.json` y se leen con `linkedin-scan --urls`.
- [x] `linkedin-scan --read easy`: solo abre las Easy Apply; el resto se mapea desde la tarjeta (`## CANAL LinkedIn · solo tarjeta`).
- [x] Títulos por tráfico (`linkedin-title-stats.json`, `linkedinTopTitles`) y presupuesto diario de 12 búsquedas, 100 páginas y 150 vistas.
- [x] Zonas de mercado (`market: true`) para EE. UU., Canadá, UE y Reino Unido: se buscan, pero no cuentan como lugar elegible.
- [~] Computrabajo: pausa → pregunta → reanuda (`computrabajo-kq.mjs`, `--resume`). Falta el primer cuestionario real.
- [~] Indeed con sesión, multipaís (residencia, región y mercados), con rotación, 30 vistas por corrida y 60 al día. Falta una corrida real limpia.

## 2. Velocidad: dos carriles, asesor y guardar al terminar cada bot (2026-12-17)

- [x] Medición: v0.1.4 tardaba ≤3 h porque iba a 0,9 s por oferta en paralelo, y eso causó el bloqueo del 28-oct. Con ritmo y todo en serie, 4–5 h.
- [x] `engines/hunt-runner.mjs --lane a|b`: LinkedIn y el resto en paralelo, en sitios distintos y dentro de `maxBots`. Imprime `✔ HUNT-STEP-DONE` por bot y solo reenvía las alertas.
- [x] `engines/channel-advisor.mjs`: propone por canal correr, solo local, rotar u omitir, y solo se aplica con `--confirm` del usuario.
- [x] LinkedIn por niveles de zona: tus lugares primero; mercados y Worldwide ≤2 búsquedas al día, cada combinación ≥7 días.
- [x] Indeed: ignora las tarjetas señuelo y los ids sintéticos, marca `gone` las ofertas 404 o vencidas, espera a que cargue la descripción y usa el encabezado como respaldo. `--urls` lee primero las ofertas dadas.
- [x] Indeed: `--jd-reserve` reserva vistas para las ofertas con "Postúlate rápidamente"; `--no-markets` limita a sitios locales.
- [x] offer-reader: `--session-sites` lee Computrabajo con sesión; `--title-signal` descarta títulos sin relación con el CV.
- [x] **Bolsas** separadas de **ATS**: sección `## CANAL Bolsas`, columna `Bolsas` en métricas y cambios en Rust `channel_of`, `metrics.ts` y `OffersView`.
- [x] Nueva fuente: Real Work From Anywhere (RSS público, remoto contratable desde cualquier país).
- [ ] **Primera caza real con los dos carriles**: medir la duración (meta 2–2,5 h) y anotarla aquí.

## 3. Mejoras del juez de optimización (2026-12-17)

- [x] Ayudante determinista para fusionar `engines/merge-offers.mjs`: filas a su `## CANAL`, dedup por URL, fila de métricas actualizada en el mismo lugar respetando sus invariantes, y filas título-solo viejas (>7 d) marcadas `[x] fuera de la ventana`. Test `merge-offers.test.mjs`; probado sobre una copia de tus datos reales (la fila de hoy queda idéntica y suma la columna `Bolsas`).
- [x] Índice de vistos entre canales (empresa + título ≥60 % parecido) antes de abrir una oferta, en offer-reader (`--no-cross-dedup` lo apaga). 38 empresas aparecían en más de un canal.
- [x] Atajo de feed sin cambios (hash de la página 1) en Dice, Hireline y Glassdoor (`feedHash`; `--feed-hash` para otros). Probado con la página guardada: la 2.ª corrida no abre las páginas siguientes.
- [x] Revisión de Chrome :9333 en `hunt-runner` antes de lanzar bots. Lo arranca solo si **no hay ningún** Chrome de automatización abierto; si hay uno colgado o en otro puerto, avisa con `⛔ HUNT-CHROME-DOWN` y nunca lo reinicia (incidente del 17-dic en la prueba).
- [x] El runner solo despierta al LM con DONE, ⛔, ⏸, NEEDS o GARY-MACHINE: antes eran 38–46 avisos al día.
- [x] Registro de comandos por engine: los pasos `DEFAULT` del runner son el registro único de flags.

## 4. Fuentes internacionales, gratuitas (juez de fuentes, 2026-12-17)

- [x] Real Work From Anywhere (RSS).
- [x] Arbeitnow (API pública; UE y Reino Unido, solo remoto; ≤5 páginas). Uso no comercial. Simulación: 40 remotas, 2 nuevas.
- [x] HN "Who is hiring" (API pública de Algolia; hilo del mes, ≤3 peticiones, solo remoto). Simulación: 117 remotas, 3 nuevas.
- [~] Reed (Reino Unido, clave gratuita del propio usuario; desactivado hasta que la guardes en Ajustes → Claves de fuentes). Falta la prueba en vivo con tu clave.
- [~] Jooble en varios países: una clave por sitio de país (`jooble` / `jooble_<cc>`), con selector de país en Ajustes → Claves de fuentes (Rust + UI + `docs/api-keys.md`). Falta que registres tus claves; después GARY crea una entrada por país en tu `portals.yml`.
- [x] Torre: **mapeado en vivo** (2026-12-17) con su propio bot `engines/torre-jobs.mjs`, 0 tokens. Lee de forma pasiva tu feed "best for me": pasa de página con la flecha › de la app (capa de accesibilidad de Flutter) y lee el JSON que pidió la propia app, sin llamadas propias a su API. **Verificar** usa la consulta de sesión de la app. Prueba: 3 páginas, 60 ofertas. En `extraBoards`. Ventana de fechas de Torre: **14 días** (decisión del dueño, 2026-12-17).
- [x] Wellfound: **mapeado en vivo** (2026-12-17) con `engines/wellfound-jobs.mjs` (lee el HTML y desplaza como una persona). Lee tu **búsqueda guardada** de `/jobs`, que Wellfound ya filtra por "acepta tu ubicación". **Verificar** usa los enlaces de candidato. Las alertas de Gmail de Wellfound se leen con sesión. En `extraBoards`. Falta: ampliar tu búsqueda guardada en Wellfound (hoy da 1 resultado de hace 3 meses).
- [ ] Welcome to the Jungle: revisado en vivo (`/en/jobs-matches`). Hoy da **0 resultados** con tus filtros (ubicación Medellín + Fully-remote + **Freelance** + USD 40K + Senior). WTTJ filtra por la ciudad o el país de la OFICINA del empleo, incluso en remoto. Falta: ampliar ubicaciones y tipo de contrato; con resultados se crea el bot (lectura pasiva del HTML, como en Wellfound).
- [x] hire.jobnewspost.com: juez → **evitar** (WordPress anónimo, dominio de 2025, empresas no verificables, formulario propio de CV). Queda en `excluded` y offer-reader lo descarta.
- Excluidos: Talent.com (CPC), Google for Jobs (sin API gratuita), EURES y Bundesagentur (endpoints no documentados), Turing, Toptal y Arc (se aplica por perfil, no por oferta), Careerjet (pendiente de sus T&C).

## 5. Pruebas en vivo pendientes (con permiso, ≤3 vistas, sin reintentar el mismo día tras un bloqueo)

- [ ] Indeed: búsqueda con sesión y lectura de descripciones (selector nuevo).
- [ ] LinkedIn: `--urls` con las pendientes de Gmail, en las vistas que sobren.
- [ ] Computrabajo: lectura con sesión desde offer-reader y un cuestionario Sí/No real.
- [ ] Arbeitnow, HN, Real Work From Anywhere y Jooble multipaís dentro de una corrida real de `scan.mjs` (las simulaciones ya funcionaron).

---

## 5b. Ronda 2026-12-17 (b): más conexiones, métricas separadas, rendimiento, tiempos

- [x] Ajustes → Claves de fuentes: **+** agrega tantas filas de Jooble por país como quieras (una clave por sitio) y **−** quita una fila. El botón **−/+** del encabezado pliega o muestra la lista y se recuerda. En pantallas angostas las filas se apilan.
- [x] **Carril HTTP (c)**: el escaneo ATS/Bolsas y el helper Web ya no ocupan un cupo de bot de navegador (`acquireSiteLock(site, { http: true })`). Siguen una sola vez por sitio y respetan la carga del equipo. Probado: con 2 bots de navegador corriendo entra el HTTP y un 3.º de navegador se rechaza.
- [x] `hunt-runner --lane c` (ATS/Bolsas en paralelo desde el minuto 0, fuera del carril b). Cada paso guarda su `channel` en el estado, y la vista Rendimiento lo usa.
- [~] **16 conexiones nuevas en Conexiones** (agrupadas por región, plegables con +/−, marca "beta"):
  - Global/remoto: Torre, Wellfound, Welcome to the Jungle, Tecla, VanHack, Xpert Direct;
  - LATAM: OCC Mundial, Bumeran, Laborum, Catho, Magneto;
  - Norteamérica: ZipRecruiter;
  - Europa: InfoJobs, StepStone;
  - Asia-Pacífico: SEEK, Naukri.
  - Bots de mapeo con 0 tokens, beta hasta tu primer inicio de sesión. `extraBoards` en tu config decide cuáles corre el carril b.
  - Integrado y probado sin conexión (`more-boards.test.mjs`, 26 conexiones = registro). **Falta**: que inicies sesión en cada una y una prueba de ≤3 vistas por sitio para fijar su marcador de sesión y sus selectores.
  - Arreglo incluido: los dominios de país de 2 niveles (`occ.com.mx`, `bumeran.com.ar`, `seek.com.au`) ya no comparten candado ni búsqueda de pestaña con otros sitios del mismo país.
- [x] **Métricas separadas**: cada conexión nueva es su propia columna en cuanto produce filas (columnas dinámicas en la app y en `merge-offers`).
- [x] **Vista Métricas con pestañas**: Ofertas · Rendimiento (minutos por carril y por bot, estados, veredictos del asesor, duración frente a la meta de 2–2,5 h) · Informes. Revisada en pantalla a 1280 y 360 px sin desplazamiento horizontal; se corrigió la tira de pestañas, que se encogía a 0 px.
- [x] **Informe semanal local** `engines/hunt-report.mjs` → `reports/hunt-<año>-W<semana>.md` (gitignorado; `check-no-pii` falla si se trackea). Contiene recomendaciones deterministas y una sección "Evaluación del agente" que completa el LM: el bot propone y el agente evalúa. Probado: `reports/hunt-2026-W51.md` generado en tu espacio de trabajo (54 líneas, sin datos personales).
- [ ] Diseño en Pencil (`pencil/gary.pen`) de Conexiones, Métricas y Ajustes: pendiente porque el editor Pencil no estaba abierto. La UI se hizo en código con los tokens de `docs/design-system.md`.

## PRÓXIMO — siguiente integración (pedido 2026-12-17; aún no empezado)

### 6. Búsquedas temporales para otras personas (amigos o conocidos)
Objetivo: buscar empleo **como favor** para otra persona sin tocar los datos, métricas ni ofertas del usuario principal, y borrarlo todo al terminar.
- [ ] **Perfiles separados**: "principal" (el usuario) y "temporales" (`temp-<id>`). Cada temporal tiene **su propio notebook/RAG en NotebookLM**, creado al iniciar con el CV y las respuestas de esa persona. Nada de esa persona se escribe en el proyecto.
- [ ] **Espacio aislado por perfil**: `profiles/<id>/` (gitignorado) con su `config/easyapply-filter.json`, `data/offers-master.md`, `data/metrics.md`, `data/cv/base/*` y `output/*`. Los engines toman la raíz del perfil activo (p. ej. `GARY_PROFILE`), sin cambiar su lógica.
- [ ] **Sesiones de los sitios**: el Chrome de automatización es de la cuenta del usuario principal. Para un temporal se decide por sitio:
  - fuentes sin sesión (API/RSS/ATS/Web/offer-reader logged-out) → se usan normal;
  - fuentes con sesión → se usan solo para **mapear**, nunca para aplicar con la cuenta del usuario principal (o un perfil de Chrome aparte si la persona inicia sesión con la suya).
- [ ] **UI**: pestañas aparte (Ofertas, Métricas y Chat del perfil temporal), un selector de perfil y una marca visible de "perfil temporal". Las métricas del principal no suman nada de los temporales.
- [ ] **Ajustes → Perfiles temporales → Borrar**: elimina `profiles/<id>/`, su notebook de NotebookLM, sus claves y locks, y sus pestañas. Pide confirmación y no se puede deshacer.
- [ ] Riesgos a cubrir:
  - cuotas diarias compartidas (LinkedIn, Indeed) entre principal y temporales, que deben **sumarse** al mismo presupuesto diario;
  - nunca aplicar con la cuenta del principal en nombre de otra persona.

### 7. Informe local de cada búsqueda semanal (para auditar y optimizar)
- [x] (hecho en la ronda 5b) Al cerrar la caza de la semana se genera `reports/hunt-<YYYY>-W<ww>.md`, **gitignorado** y nunca subido a git. Contiene:
  - duración por carril y por engine (de `output/hunt/state-*.json`);
  - vistas y búsquedas usadas contra los presupuestos;
  - bloqueos;
  - rendimiento por canal: reales, aplicadas, remotas y locales;
  - lo que propuso el asesor y lo que se confirmó;
  - tokens de la caza;
  - recomendaciones de optimización para la semana siguiente.
- [x] Generado por un engine determinista (`engines/hunt-report.mjs`, 0 tokens) a partir de `data/metrics.md`, `data/offers-master.md`, `output/hunt/*` y los logs. El LM solo añade la sección de estrategia.
- [x] Agregar `reports/` a `.gitignore` y al chequeo `check-no-pii`, de modo que falle si alguna vez se trackea.

### 8. Tipo de empleo en el perfil: tiempo completo · medio tiempo · freelance (pedido 2026-12-17)
Objetivo: que GARY cubra a futuro los tres tipos de trabajo, no solo tiempo completo.
- [ ] **Onboarding / perfil**: nueva pregunta "¿Qué tipo de empleo buscas?" con opción múltiple: tiempo completo, medio tiempo, freelance/por proyecto. La respuesta se guarda **en el RAG de NotebookLM** y en el `config/easyapply-filter.json` generado (`jobTypes: [...]`, gitignorado). Nunca se escribe en el proyecto.
- [ ] **Filtros por fuente** desde `jobTypes`, solo donde el sitio lo soporta:
  - LinkedIn "Job type" (pastilla propia, sin URL fabricada);
  - Indeed `jt=` / "Tipo de empleo";
  - Computrabajo "jornada";
  - Hireline `--hl-jk`;
  - el campo `job_types` de Arbeitnow;
  - en el resto, la tarjeta o el JD decide (puerta determinista por texto: "part-time", "medio tiempo", "freelance", "contract", "por proyecto").
- [ ] **Fuentes freelance** (investigar y conectar solo si son gratuitas): plataformas de proyectos por API o sesión, siempre **mapear** y nunca pujar ni aplicar automáticamente sin una regla del dueño. Pasa por `website-analyzer` y por el juez de fuentes.
- [ ] **Triage y mapa**: cada fila lleva su tipo (`FT · PT · Freelance`). El asesor de canales mide el rendimiento por tipo y las métricas pueden filtrar por tipo.
- [ ] **Kit de aplicación**: CV y carta adaptados al tipo (p. ej. propuesta de proyecto para freelance) desde el RAG.
