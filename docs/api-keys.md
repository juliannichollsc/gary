# Optional job-source keys — Jooble · Reed

> Candidate-agnostic guide for **every GARY user**. Each source is **optional**: without a key GARY simply skips
> it (the scan prints `ℹ jooble: no key (optional source)` / `ℹ reed: no key …`), every other channel works the same.
> **Español:** abajo de cada paso va un resumen en español.

GARY never ships a shared key. Each person registers **their own free key** (2–5 minutes), because the free plan
is per person and the provider's terms forbid sharing one account. The keys are stored in a **file only your user can
read, outside the project** (never uploaded to GitHub, never in `portals.yml`, never in a log line):

- Linux / macOS: `~/.config/gary/source-keys.json` (permissions `600`)
- Windows: `%APPDATA%\gary\source-keys.json`

Why a file and not the system keychain: it is a free, rate-capped key you can revoke any time, and the keychain
made Linux ask to unlock a locked keyring (and froze the app). GARY's chat agent is denied reading that file; the
search engines read it directly, so the key is never placed in the chat terminal.
*ES: las claves van en un archivo que solo tu usuario puede leer, fuera del proyecto; nunca se suben.*

| Source | What it adds | Cost | Free limit | Key |
|---|---|---|---|---|
| **Jooble** | aggregator in ~70 countries (traffic top-15 worldwide) | free | 100 requests/day per key | one key **per country site** |
| **Reed** | United Kingdom's largest job board (~110k new jobs/month) | free | GARY uses ≤8 requests per search | one key, id `reed` |

---

## 1. Jooble

1. Pick the **Jooble site of the country whose offers you want**. The key only works for that site:
   `jooble.org` = United States · `uk.jooble.org` = United Kingdom · `de.jooble.org` = Germany · `co.jooble.org` =
   Colombia · `mx.jooble.org` = Mexico · … (pattern `<country-code>.jooble.org`).
   *ES: elige el sitio de Jooble del país cuyas ofertas quieres; la clave sólo sirve para ese sitio.*
2. Open `https://<that site>/api/about` (e.g. https://jooble.org/api/about) and fill the form: name, position (e.g.
   "job seeker"), e-mail, website (your LinkedIn or GitHub is fine), phone → **Send request**.
   *ES: abre `/api/about` de ese sitio, llena el formulario y envíalo.*
3. The key arrives **by e-mail** (check spam). It looks like `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`.
   *ES: la clave llega por correo (revisa spam).*
4. In GARY: **Ajustes → Claves de fuentes** → `jooble.org` key in **Jooble API key**, or pick the country in
   **Jooble key for another country** (`co.jooble.org`, `uk.jooble.org`, …) → paste → **Guardar claves**. You can save
   **one key per country** (each is stored as `jooble` / `jooble_<cc>`; several countries = more offers).
   *ES: pega la de jooble.org en "Jooble API key" o elige el país en "Clave de Jooble de otro país"; puedes guardar una
   clave por país.*
5. For every country site with a saved key, GARY's `portals.yml` needs one Jooble entry with that site's `careers_url`
   (`https://co.jooble.org/api/`) — tell GARY in the chat which countries you added and it writes them (the queries are
   your CV titles; no key ever goes into `portals.yml`). *ES: dile a GARY qué países agregaste y él crea una entrada por sitio.*

## 2. Reed (United Kingdom)

Only useful if you look for jobs **in the UK or remote for UK employers** — Reed lists UK offers only.
*ES: solo sirve si buscas empleo en Reino Unido o remoto para empresas de Reino Unido.*

1. Open https://www.reed.co.uk/developers/jobseeker and sign in (or create a free Reed account).
   *ES: abre la página de desarrolladores de Reed e inicia sesión (cuenta gratuita).*
2. Fill the short form (name, e-mail, website — your LinkedIn or GitHub is fine, what you will use it for: "personal
   job search") and accept the terms. *ES: llena el formulario corto y acepta los términos.*
3. Your **API key** appears on the page / arrives by e-mail. It looks like `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`.
   *ES: la clave aparece en la página o llega por correo.*
4. In GARY: **Ajustes → Claves de fuentes → "Reed API key — reed.co.uk (UK)"** → paste it and save (or the environment
   variable `GARY_REED_KEY`, see "Running the engines from your own terminal" below). *ES: pégala en Ajustes → Claves
   de fuentes → "Reed API key" y guarda.*
   Free (checked 2026-12-23): the key is self-serve with a free Reed account; no paid tier is mentioned. If Reed ever
   asks for payment, the source is removed (free sources only).
5. Tell GARY in the chat to **enable Reed** — it sets `enabled: true` on the Reed entry of `portals.yml` (it ships
   disabled because it needs your key). *ES: pídele a GARY en el chat que active Reed.*

GARY sends it only in the request's `Authorization` header (never in a URL or a log line), with your CV titles +
"remote" as keywords: ≤8 searches × 100 results per run.

## Why not Adzuna

Adzuna was evaluated and **dropped (2026-12-15)**: a new developer account only gets **25 test calls**, and real use
("API Access", 500 calls/day) needs a credit card and a paid plan. One GARY search alone can take ~30 calls, and GARY
only wires **free** sources. *ES: Adzuna se descartó: solo da 25 llamadas de prueba y luego pide tarjeta y plan de pago.*

## 3. Make the search use them

Nothing else to do: the **next search** reads them (no restart). Ask for a search as usual — the ATS scan includes
Jooble (and Reed, once enabled) with your CV titles. *ES: no hay que reiniciar nada; la próxima búsqueda ya las usa.*

Check it worked: `node engines/scan.mjs --dry-run --company jooble` (or `--company reed`) in the chat terminal — no
`ℹ … no key` line and a "Total jobs found" count.

## Running the engines from your own terminal (advanced)

Without the app you can also write the file by hand (`{ "jooble": "…", "jooble_co": "…", "reed": "…" }`,
then `chmod 600`), or export an environment variable for one session only (it wins over the file):

```bash
export GARY_JOOBLE_KEY='…'          # PowerShell: $env:GARY_JOOBLE_KEY='…'   (jooble.org)
export GARY_JOOBLE_KEY_CO='…'       # one per country site: GARY_JOOBLE_KEY_<CC>
export GARY_REED_KEY='…'            # PowerShell: $env:GARY_REED_KEY='…'
node engines/scan.mjs --dry-run
```

Never put a key in `portals.yml`, `.env` committed files, an issue or a screenshot — the providers refuse a
`careers_url` that contains one.

## Troubleshooting

| Message | Meaning | Fix |
|---|---|---|
| `ℹ jooble: no key` / `ℹ reed: no key` | no key saved | save it in Settings → Claves de fuentes |
| `HTTP 401` / `HTTP 403` (Reed) | wrong or revoked key | copy the key again from reed.co.uk/developers |
| `HTTP 403` (Jooble) | wrong key, or a key of another country site | check the `careers_url` host matches the site you registered on |
| `HTTP 429` | daily limit reached | wait until tomorrow (Jooble resets at 00:00 UTC) — GARY stops that host for the run, never retries |
| `Remove` / `Quitar` in Settings | deletes the key from the file | — |
