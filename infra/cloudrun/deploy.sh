#!/bin/bash
set -e

PROJECT_ID=$1
REGION=${2:-us-central1}
SERVICE_NAME=${3:-stepwise-api}

if [ -z "$PROJECT_ID" ]; then
    echo "Usage: ./deploy.sh <PROJECT_ID> [REGION] [SERVICE_NAME]"
    exit 1
fi

echo "Deploying $SERVICE_NAME to project $PROJECT_ID in $REGION..."

# Make sure we're authenticated (or running in Cloud Shell/Cloud Build)
gcloud config set project $PROJECT_ID

# Deploy using source (Cloud Build pack)
# CRITICAL: --timeout=3600 keeps WebSocket connections alive (default is 60s — sessions drop)
gcloud run deploy $SERVICE_NAME \
    --source ../../apps/api \
    --region $REGION \
    --allow-unauthenticated \
    --timeout=3600 \
    --concurrency=80 \
    --max-instances=3 \
    --set-env-vars "GOOGLE_CLOUD_PROJECT=$PROJECT_ID,ALLOWED_ORIGINS=*" \
    --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest"
    # To pass Gemini API key from Secret Manager (recommended for prod):
    # --set-secrets GEMINI_API_KEY=projects/$PROJECT_ID/secrets/GEMINI_API_KEY:latest

echo ""
echo "Deployment finished. Update apps/web/.env.production with the service URL:"
gcloud run services describe $SERVICE_NAME --region $REGION --format "value(status.url)"
