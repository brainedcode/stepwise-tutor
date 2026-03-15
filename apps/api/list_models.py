import os
from google import genai
from dotenv import load_dotenv

load_dotenv()
client = genai.Client()

def list_models():
    models = client.models.list()
    for m in models:
        print(m.name, getattr(m, 'supported_generation_methods', []))

if __name__ == "__main__":
    list_models()
