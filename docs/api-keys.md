# Optional job-source key — Jooble

> Candidate-agnostic guide for **every GARY user**. The source is **optional**: without a key GARY simply skips
> it (the scan prints `ℹ jooble: no key (optional source)`), every other channel works the same.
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
4. In GARY: **Ajustes → Claves de fuentes → Jooble API key** → paste → **Guardar claves**.
   *ES: pégala en Ajustes → Claves de fuentes y guarda.*
5. If your key is NOT from `jooble.org` (US), tell GARY in the chat — it sets `careers_url` of the Jooble entry in
   `portals.yml` to your site (`https://uk.jooble.org/api/`). *ES: si tu clave no es de jooble.org, díselo a GARY en el chat.*

## Why not Adzuna

Adzuna was evaluated and **dropped (2026-12-15)**: a new developer account only gets **25 test calls**, and real use
("API Access", 500 calls/day) needs a credit card and a paid plan. One GARY search alone can take ~30 calls, and GARY
only wires **free** sources. *ES: Adzuna se descartó: solo da 25 llamadas de prueba y luego pide tarjeta y plan de pago.*

## 2. Make the search use them

Nothing else to do: the **next search** reads them (no restart). Ask for a search as usual — the ATS scan includes
Jooble with your CV titles. *ES: no hay que reiniciar nada; la próxima búsqueda ya las usa.*

Check it worked: `node engines/scan.mjs --dry-run --company jooble` in the chat terminal — no `ℹ … no key`
line and a "Total jobs found" count.

## Running the engines from your own terminal (advanced)

Without the app you can also write the file by hand (`{ "jooble": "…" }`,
then `chmod 600`), or export an environment variable for one session only (it wins over the file):

```bash
export GARY_JOOBLE_KEY='…'          # PowerShell: $env:GARY_JOOBLE_KEY='…'
node engines/scan.mjs --dry-run
```

Never put a key in `portals.yml`, `.env` committed files, an issue or a screenshot — the providers refuse a
`careers_url` that contains one.

## Troubleshooting

| Message | Meaning | Fix |
|---|---|---|
| `ℹ jooble: no key` | no key saved | save it in Settings → Claves de fuentes |
| `HTTP 403` (Jooble) | wrong key, or a key of another country site | check the `careers_url` host matches the site you registered on |
| `HTTP 429` | daily limit reached | wait until tomorrow (Jooble resets at 00:00 UTC) — GARY stops that host for the run, never retries |
| `Remove` / `Quitar` in Settings | deletes the key from the file | — |
