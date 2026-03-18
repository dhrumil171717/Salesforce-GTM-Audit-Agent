# Salesforce GTM Audit Agent

Automated GTM audit web app for:

- Duplicate tags tracking the same event/pixel
- Tags missing consent handling
- Naming violations against Salesforce naming convention
- Media tags that are expired or missing expiry dates

## Run

```bash
npm install
npm run audit:web
```

Open:

`http://localhost:3031/gtm-audit`

## Input

- GTM container export JSON
- Naming doc URL (defaults to the Salesforce global naming standard)

## Output

- On-screen grouped findings
- JSON export
- CSV export

## Sample Files

- Use `samples/gtm-container-sample.json` for a quick smoke test.
- See `samples/README.md` for sample usage details.

## Public Hosting

### Option A: Render (recommended)

1. Create a new GitHub repo and push this folder.
2. In Render, choose **Blueprint** deployment and select the repo.
3. Render will read `render.yaml` and create a web service.
4. After deploy, open:
   - `https://<your-service>.onrender.com/gtm-audit`

Environment variables used:

- `NODE_ENV=production`
- `NAMING_DOC_URL` (already set in `render.yaml` to your Salesforce naming standard)

### Option B: Docker (any cloud)

Build and run locally:

```bash
docker build -t salesforce-gtm-audit-agent .
docker run -p 3031:3031 -e PORT=3031 -e NODE_ENV=production salesforce-gtm-audit-agent
```
