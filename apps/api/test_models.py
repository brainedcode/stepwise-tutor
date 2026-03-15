import os
import asyncio
from google import genai
from google.genai import types
from dotenv import load_dotenv

load_dotenv()
client = genai.Client()

async def test_model(model_name):
    print(f"Testing {model_name}...")
    try:
        async with client.aio.live.connect(model=model_name, config={"response_modalities": ["TEXT"]}) as session:
            print(f"SUCCESS: {model_name} is perfectly valid for live/bidi!")
    except Exception as e:
        print(f"FAILED: {model_name} -> {e}")

async def main():
    await test_model("gemini-2.0-flash-exp")
    await test_model("gemini-2.0-flash")
    await test_model("gemini-2.5-flash")

if __name__ == "__main__":
    asyncio.run(main())
