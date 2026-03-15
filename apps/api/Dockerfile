# Use the official lightweight Python image.
# https://hub.docker.com/_/python
FROM python:3.11-slim

# Allow statements and log messages to immediately appear in the Knative logs
ENV PYTHONUNBUFFERED True

# Copy local code to the container image.
ENV APP_HOME /app
WORKDIR $APP_HOME

# Copy deps
COPY requirements.txt .

# Install production dependencies.
RUN pip install --no-cache-dir -r requirements.txt

# Copy the rest of the application
COPY . ./

# Run the web service on container startup.
# Cloud Run automatically injects the PORT environment variable.
# --workers 1: WS sessions are held in-process; multiple workers would split state.
CMD exec uvicorn main:app --host 0.0.0.0 --port ${PORT:-8080} --workers 1
