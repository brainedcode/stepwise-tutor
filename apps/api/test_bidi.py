import os
import asyncio
from google import genai
from google.genai import types
from dotenv import load_dotenv

load_dotenv()
client = genai.Client()

async def find_bidi_model():
    models = client.models.list()
    for m in models:
        model_name = m.name.replace("models/", "")
        if "gemini" not in model_name: 
            continue
        try:
            async with client.aio.live.connect(model=model_name, config={"response_modalities": ["AUDIO"]}) as session:
                print(f"SUCCESS: {model_name} works!")
        except Exception as e:
            msg = str(e)
            if "not supported" not in msg and "not found" not in msg:
                print(f"FAILED {model_name}: {msg}")
    print("Done testing!")

if __name__ == "__main__":
    asyncio.run(find_bidi_model())
