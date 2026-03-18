# Samples

This folder stores non-production files to help teammates quickly test the GTM Audit Agent.

## Files

- `gtm-container-sample.json`: Minimal GTM export-like structure for local smoke tests.
- `audit-request-example.json`: Example metadata payload for documentation/reference.

## Usage

1. Start the app:
   - `npm run audit:web`
2. Open `http://localhost:3031/gtm-audit` (or your configured port).
3. Upload `gtm-container-sample.json`.
4. Run the audit and inspect duplicate, consent, naming, and media expiry findings.
