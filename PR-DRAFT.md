# Estado del trabajo — retomar desde acá

Este archivo vive solo en `perf/scale-to-2k-selection`. No está en `upstream-pr`, así que
nunca se va a colar en un PR a davidarroyo1234.

## Ramas

| rama | qué tiene | para qué |
|---|---|---|
| `upstream-pr` | 5 commits: perf + bugs + harness | **PR a upstream.** Listo para abrir. |
| `perf/scale-to-2k-selection` | lo anterior + 3 commits de toolchain/runtime | Fork propio. PR aparte, después. |

Ambas pusheadas a `notluquis/InstagramUnfollowers`.

## Pendiente antes de abrir el PR

- [ ] Probar en la cuenta real: que el escaneo llegue a 100% y que el checkbox ALL quede habilitado.
- [ ] Correr `scripts/console-profiler.js` y ver si la latencia de click quedó baja de verdad.
- [ ] Rebase sobre `upstream/master` por si se movió.
- [ ] Decidir qué hacer con el PR #303 (badge de last-post), abierto sin review desde el 17-jun-2026.

## Cuerpo del PR (borrador)

> ### Qué arregla
>
> Seleccionar cuentas se ponía cada vez más lento mientras más había seleccionadas, hasta
> congelar Safari en una cuenta con 2.000 following.
>
> La causa está en `Toolbar.tsx`: los dos checkboxes de select-all calculaban `checked` en un
> IIFE inline que reconstruía la lista completa y después corría
> `displayed.every(u => selected.some(s => s.id === u.id))` — O(D × S). `every` corta apenas
> encuentra uno sin seleccionar, así que mientras menos queden por seleccionar, más lejos
> llega antes de cortar: el costo sube con la selección. Además `getUsersForDisplay` era
> O(N × W) por usar `Array.find` sobre la whitelist, y corría 3 veces por render.
>
> Medido en WebKit 26.5 con 2.000 cuentas, whitelist de 300, el CSS real de Instagram cargado
> y avatares de 150px, headless y headed:
>
> | | selección casi vacía | todo seleccionado |
> |---|---|---|
> | antes | js p50 15 ms | js p50 21 ms |
> | después | js p50 3 ms | js p50 3 ms |
>
> ### El select-all nunca se habilitaba
>
> Está gateado en `percentage < 100`, y el porcentaje era `edges recibidos / count`. El `count`
> que reporta Instagram supera lo que entrega (cuentas borradas o bloqueadas, y usuarios
> repetidos entre páginas del cursor). Se quedaba en 99% y ambos checkboxes quedaban
> deshabilitados para siempre, dejando la selección manual como única opción.
>
> Ahora fuerza 100% cuando Instagram informa que no hay página siguiente, y deduplica por id.
>
> Cierra #307, #285, #253, #234, #160, #186, #236.
>
> ### Dos bugs de riesgo de bloqueo
>
> **Tormenta de peticiones.** El loop de escaneo hacía `catch { continue }` sin pausa y sin
> mirar `response.ok`. Un 429 caía al catch y reintentaba de inmediato. Con Instagram mockeado
> devolviendo 429 permanente: 2.617 peticiones en 20 segundos, ~131/s, justo cuando está
> limitando. Ahora hace backoff 5/10/20/40/80s y corta a los 5 fallos: 5 peticiones.
>
> **Unfollows contra un bloqueo activo, registrados como éxito.** `fetch` solo rechaza por error
> de red, así que un 400 con `feedback_required`, o un 200 cuyo body dice `{"status":"fail"}`,
> resolvían igual y se anotaban como exitosos mientras el loop seguía posteando el resto de la
> cola. Ahora se verifica la respuesta y se corta a los 3 fallos seguidos.
>
> | | POSTs | log |
> |---|---|---|
> | antes | 5 | 5 como éxito, 0 como fallo |
> | después | 3 (corta) | 0 como éxito, 3 como fallo |
>
> ### Verificación
>
> `npm run check` corre las aserciones y el benchmark, sin dependencias ni framework de tests.
> Aparte, los caminos de escaneo y de unfollow se probaron punta a punta en WebKit contra un
> Instagram mockeado servido desde `https://www.instagram.com/`, con el bundle real.
>
> `?count=N` en el preview local genera un set sintético para perfilar a escala real sin tocar
> Instagram.

## Lo que se midió y NO era el problema

Anotado para no volver a intentarlo:

- **backdrop-filter en el sidebar sticky y sombras de 48px.** Sin diferencia medible, headless
  ni headed. Se aplicó, se midió, se revirtió.
- **Shadow DOM.** El CSS real de Instagram son 1 MB y ~16.000 reglas. Con y sin él cargado: 3 ms
  en ambos casos. WebKit descarta reglas que no matchean casi gratis. No compra velocidad.
- **Loader de 300 bytes.** Muerto por CSP: el `connect-src` que enforcea Instagram no incluye
  `github.io`, así que el fetch al bundle se bloquea sin importar cómo entre el código. La
  alternativa real para Safari es un userscript (corre en contexto de extensión).
- **Purgar CSS.** Coverage dice que 34,8% de las reglas nunca matchean, pero no sirve como lista
  de purga: `.clr-red` aparece como muerta solo porque ningún unfollow falló durante la medición.
  Un pase estático encuentra apenas 8 clases que el código nunca nombra, todas triviales.

## Lo que nunca se reprodujo

No se logró reproducir un congelamiento. 21 ms por click es pesado, no es "se pega". La variable
que falta medir es el runtime vivo de Instagram: `document.body.innerHTML = ""` borra el DOM pero
deja sus observers y timers corriendo, compitiendo por el mismo hilo. Para eso está
`scripts/console-profiler.js`.

## Aviso para el PR del toolchain

El salto de ES5 a es2020 es donde un maintainer va a frenar: el sitio público sirve a todo el
mundo, no solo a un Safari 27. Conviene decirlo en el cuerpo del PR antes de que lo pregunten.
