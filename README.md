# Home Assistant

A local web app that gives appliance advice from your photos. It has three modes: **Washing Machine**, **Microwave** and **Refrigerator**.
You upload one or more photos, a local vision model analyzes them, and the app shows the results in English under **What I See**, **Recommendation** and, when needed, **What to Check**.

Everything runs on your computer:

- The browser sends photos to this app's own endpoint (`/api/analyze`).
- The endpoint sends them to a local [Ollama](https://ollama.com) server (`http://127.0.0.1:11434`).
- There are no paid APIs, no API keys and no cloud services.
- Photos and results are kept only in the open browser tab. They are not saved to disk, a database or logs. Closing or reloading the tab clears them.

The app gives advice only. It does not connect to or control any appliance.

## Requirements

- Windows 11
- [Node.js](https://nodejs.org) 20 or newer (tested with Node 24)
- [Ollama for Windows](https://ollama.com/download), free
- A vision-capable model in Ollama. The default is `qwen3-vl:2b-instruct` (about 1.9 GB). It runs on an RTX 3050 Ti with 4 GB of VRAM.

> Tip: keep the project outside OneDrive (for example in `%USERPROFILE%\home-assistant`), so that `node_modules` is not synced.

## Setup and start (Windows PowerShell)

```powershell
# 1. Go to the project folder
cd $HOME\home-assistant

# 2. Install dependencies (only needed once)
npm install

# 3. List installed local models and check that the model accepts images
ollama list
ollama show qwen3-vl:2b-instruct     # "Capabilities" must include "vision"

# 4. Only if the model is missing: download it (about 1.9 GB)
# ollama pull qwen3-vl:2b-instruct

# 5. Create the local settings file (only needed once)
Copy-Item .env.example .env.local
notepad .env.local                    # optional: change VISION_MODEL etc.

# 6. Make sure Ollama is running.
#    Usually it starts with Windows (llama icon in the system tray).
#    If not, start the Ollama app from the Start menu, or run this in a separate PowerShell window:
# ollama serve

# 7. Build and start the app
npm run build
npm run start

# 8. Open the app in your browser
Start-Process http://localhost:3000
```

For development with automatic reload, use `npm run dev` instead of steps 7 and 8. The address is the same: http://localhost:3000.

To use a different port:

```powershell
npm run start -- -p 3005
```

### Settings (`.env.local`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Address of the local Ollama server |
| `VISION_MODEL` | `qwen3-vl:2b-instruct` | Ollama model used for the analysis. It must support images. |
| `OLLAMA_NUM_CTX` | `16384` | Model context size. Lower it, e.g. to `8192`, if you run out of GPU memory. |
| `OLLAMA_TIMEOUT_MS` | `240000` | Maximum time for one analysis |

You can also set a variable for a single PowerShell session without editing the file:

```powershell
$env:VISION_MODEL = "qwen2.5vl:3b"
npm run start
```

Restart the app after you change a setting.

### Choosing a model

Before you switch models, check that the new model supports images:

```powershell
ollama list
ollama show <model-name>              # "Capabilities" must list "vision"
```

Text-only models, such as `qwen3:4b` or `qwen2.5:1.5b`, do not work. In that case the app shows "…cannot read images (it is a text-only model)".

The model `qwen3-vl:2b-instruct` was chosen with this test. The script sent a test image with a red circle and the text "WASH AT 30 C" / "BLUE 4721" to the local API.

- `qwen3-vl:2b-instruct` named the red circle and transcribed both lines correctly in about 11 s.
- `qwen2.5vl:3b` transcribed the text but did not describe the shape or its color.

## How to use

1. Choose **Washing Machine**, **Microwave** or **Refrigerator**.
2. Click **Upload Photos**, or drag photos into the box. JPEG, PNG and WebP files are accepted, up to 6 photos with a maximum of 25 MB each.
   - Each photo has a preview and can be replaced or removed before you analyze.
   - Large photos are reduced in the browser to at most 1600 px on the longest side, at high JPEG quality, so that label text stays readable.
   - Photos that are already small enough are sent unchanged.
3. Optionally add a note. In Microwave mode you can also choose **Reheat / Cook / Defrost**.
4. Click **Analyze Photos**. The first analysis takes longer while the model loads into GPU memory.
5. Update the analysis without uploading your photos again:
   - Answer a question in **What to Check** and click **Update Analysis**.
   - Click **Not "…"? Correct it** on a result if the model recognized an item wrongly.
   - Add another photo, such as a close-up of a label, and click **Analyze Photos Again**.

Every value in a result shows where it comes from:

- **From care label**, **From package** or **From machine panel**: read from a photo
- **From you**: from your answer or note
- **Suggestion**: general advice
- **Needs info**: still missing

## How the analysis works

- The model must return JSON that matches a fixed schema. The schema is sent to Ollama in the `format` field.
  - Every schema has the fields `observations`, `readableText`, `followUpQuestions` and `warnings`, plus fields for each device.
  - For example, the Refrigerator schema has `results` with one entry per product.
- The server validates the answer with zod. If the JSON is invalid, the server retries once and then shows a clear error.
- A small model does not always follow instructions, so the safety rules are also enforced in code (`src/lib/rules/`):

**Washing Machine**
- Colour groups (white/light, dark, bright colours) are separated by the code. Example output: "Wash the white T-shirt separately from the black trousers."
- Care-label values are trusted only if a photo was recognized as a care label and the numbers appear in the transcribed text.
- If the care label cannot be read, the app asks for a close-up photo, or for the fabric and the temperature written on the label.
- Program names from the machine panel are used only when they were read from a panel photo. Without a panel photo, the app suggests a general program type.
- A spin speed is suggested only when the fabric and the program are known.
- If the care labels do not match, the app suggests separate loads.

**Microwave**
- A time is shown only in one of these cases:
  - The package instructions are readable. The app also says which wattage and portion they apply to.
  - The goal, the microwave's wattage, the portion and the food's state (frozen or chilled) are all known.
- Otherwise the app asks for the missing information.
- Raw meat and poultry never get a time based on a photo.
- If the container may not be microwave-safe, the app asks you to check its marking.

**Refrigerator**
- Each product gets its own result.
- Ice and ice cream always go to the Freezer. A closed cola goes to the Refrigerator compartment.
- When storage depends on whether the product is opened or on the package, the app asks.
- The app removes any claim that food is fresh, safe to eat or expires on a certain date.

## Error messages

| Situation | Message shown |
| --- | --- |
| Ollama is not running | "The local AI model server (Ollama) is not running or cannot be reached." The message also has a **Try Again** button. |
| Model is not installed | "The model "…" is not installed in Ollama." The message also shows the `ollama pull` command. |
| Model cannot read images | "The model "…" cannot read images (it is a text-only model)." |
| File is not a valid JPEG/PNG/WebP | "Photo N (…) is not a valid JPEG, PNG or WebP image." |
| Answer is invalid or incomplete | "The local model returned an answer in an unexpected format." with a **Try Again** button |
| Analysis takes too long | "The local model took too long to analyze the photos." |

The status in the top right corner shows whether the model is ready. Use **Check again** to refresh it after you start Ollama.

## Food safety sources

The microwave and refrigerator rules follow general guidance from official U.S. food safety agencies:

- U.S. FDA, *Are You Storing Food Safely?*: https://www.fda.gov/consumers/consumer-updates/are-you-storing-food-safely
  - Refrigerator at or below 4 °C (40 °F) and freezer at −18 °C (0 °F).
  - Follow the storage directions on labels.
- USDA FSIS, *Cooking Safely in the Microwave Oven*: https://www.fsis.usda.gov/food-safety/safe-food-handling-and-preparation/food-safety-basics/cooking-safely-microwave-oven
  - Use microwave-safe containers, stir or rotate the food, and allow standing time.
  - Check the temperature with a food thermometer, because microwaves leave cold spots.
- USDA FSIS, *Safe Minimum Internal Temperature Chart*: https://www.fsis.usda.gov/food-safety/safe-food-handling-and-preparation/food-safety-basics/safe-temperature-chart
  - Poultry, leftovers and casseroles: 74 °C (165 °F).
- USDA FSIS, *Leftovers and Food Safety*: https://www.fsis.usda.gov/food-safety/safe-food-handling-and-preparation/food-safety-basics/leftovers-and-food-safety
  - Reheat leftovers to 74 °C (165 °F).
- USDA FSIS, *The Big Thaw — Safe Defrosting Methods*: https://www.fsis.usda.gov/food-safety/safe-food-handling-and-preparation/food-safety-basics/big-thaw-safe-defrosting-methods
  - Cook food right away after thawing it in the microwave.
- FoodSafety.gov, *Cold Food Storage Charts*: https://www.foodsafety.gov/food-safety-charts/cold-food-storage-charts

The FDA page was checked when this README was written. The USDA FSIS and FoodSafety.gov pages blocked automated access and could not be checked then. Their content is cited from these well-known official pages, so open the links to confirm the current wording.

## Project structure

```
src/app/page.tsx                 Entry page
src/app/api/analyze/route.ts     POST: validates the request, calls the model, returns the structured result
src/app/api/health/route.ts      GET: checks Ollama, the model and its image support
src/components/                  UI (device selection, photo upload, results, follow-up questions, corrections)
src/lib/model-schemas.ts         JSON schemas for the model output (also used for validation)
src/lib/prompts.ts               Prompts for each device
src/lib/rules/                   Rules for each device that turn the model output into the final advice
src/lib/ollama.ts                Ollama client and error messages
src/lib/request.ts               Request validation (file type by file signature, size and count limits)
src/lib/client-images.ts         Photo checks and resizing in the browser
```
