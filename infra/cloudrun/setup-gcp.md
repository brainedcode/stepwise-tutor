# Google Cloud Setup Guide (StepWise Tutor)

## 1. Project Creation
Create a new project in Google Cloud:
```bash
gcloud projects create my-stepwise-project
gcloud config set project my-stepwise-project
```

## 2. Enable APIs
Enable Cloud Run, Firestore, and Vertex AI (or Gemini API):
```bash
gcloud services enable run.googleapis.com
gcloud services enable firestore.googleapis.com
gcloud services enable aiplatform.googleapis.com # For Vertex API usage
```

## 3. Configure Firestore
In the Firebase or Google Cloud Console:
1. Go to Firestore.
2. Click **Create Database**.
3. Choose "Native mode".
4. Choose the region matching your Cloud Run deployment (e.g., `us-central1`).
5. (Optional but recommended) Set basic security rules if accessed via SDK, but since our backend is doing access, Admin SDK / default SA bypasses rules.

## 4. Run Cloud Run Deploy

### Automatic Build
You can use the provided script which points to the source root:
```bash
chmod +x infra/cloudrun/deploy.sh
./infra/cloudrun/deploy.sh my-stepwise-project
```

### Or build standard image
```bash
cd apps/api
gcloud run deploy stepwise-api --source . --allow-unauthenticated
```

## 5. IAM Roles for Service Account
Cloud Run runs as the Default Compute Service Account (or a custom one). Ensure the account has these roles:
- `roles/datastore.user` (allow to read/write Firestore)
- `roles/aiplatform.user` (allow access to Vertex Models if using Application Default Credentials)

To grant:
```bash
PROJECT_NUMBER=$(gcloud projects describe $PROJECT_ID --format="value(projectNumber)")
gcloud projects add-iam-policy-binding $PROJECT_ID \
    --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
    --role="roles/datastore.user"
```
