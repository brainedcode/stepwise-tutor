import sys

try:
    from google import adk
    print("Found google.adk")
    print("DIR google.adk:", dir(adk))
    
    # Try finding bidi
    from google.adk import bidi
    print("DIR google.adk.bidi:", dir(bidi))
except Exception as e:
    print("Error importing google.adk:", e)
    
try:
    import adk
    print("Found adk")
    print("DIR adk:", dir(adk))
except Exception as e:
    print("Error importing adk:", e)
