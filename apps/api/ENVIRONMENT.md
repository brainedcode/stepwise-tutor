# API environment variables

Set these in `apps/api/.env` (local) or Cloud Run env vars.

## Required
- `GEMINI_API_KEY`: Gemini API key.

## ADK BiDi model selection
- `GEMINI_ADK_MODEL` (default: `gemini-2.5-flash`)
- `GEMINI_MODEL_NAME` (optional shared override)

> If a specific model is not available in your project/region, switch to a supported model from `client.models.list()`.

## Optional
- `ALLOWED_ORIGINS` (comma-separated list)
- `GOOGLE_CLOUD_PROJECT`
- `GOOGLE_APPLICATION_CREDENTIALS`
