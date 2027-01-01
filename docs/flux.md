# FLUX generation and editing

Character Forge runs FLUX through **your own ComfyUI server**. It does not
include a hosted FLUX provider, model weights or a ComfyUI installation. Every
FLUX generation and edit is sent to the server URL set in **Studio settings**,
including the prompt and any mapped reference images. The card editor shows that
destination. OpenAI and Google cards run on their own hosted services and do not
use FLUX.

## Variants and licenses

| Bundled preset | Operation | Model license |
| --- | --- | --- |
| FLUX.1 [schnell] text to image | Generate | Apache-2.0 |
| FLUX.1 [dev] text to image | Generate | FLUX.1 [dev] Non-Commercial License |
| FLUX.1 Kontext [dev] source edit | Edit the source image | FLUX.1 [dev] Non-Commercial License |
| FLUX.2 [klein] 4B text to image | Generate | Apache-2.0 |
| FLUX.2 [klein] 4B source edit | Edit the source image | Apache-2.0 |
| FLUX.2 [klein] 4B edit with character reference | Edit the source with one character reference | Apache-2.0 |

Read the license on each model page before downloading or using it, especially
for commercial work. Access to some repositories requires accepting terms on
Hugging Face. Other FLUX variants, such as FLUX.2 [dev], FLUX.2 [klein] 9B and
the hosted-only Pro models, have no preset. Downloadable variants can be
imported as your own API-format workflow under their own licenses.

## Model files and hardware

Place files under the `models` folder of ComfyUI, keeping these names. If yours
differ, export your own workflow from ComfyUI and import that instead.

| File | Used by | Download |
| --- | --- | --- |
| `diffusion_models/flux1-schnell.safetensors` | schnell | [black-forest-labs/FLUX.1-schnell](https://huggingface.co/black-forest-labs/FLUX.1-schnell) |
| `diffusion_models/flux1-dev.safetensors` | dev | [black-forest-labs/FLUX.1-dev](https://huggingface.co/black-forest-labs/FLUX.1-dev) |
| `diffusion_models/flux1-dev-kontext_fp8_scaled.safetensors` | Kontext | [Comfy-Org/flux1-kontext-dev_ComfyUI](https://huggingface.co/Comfy-Org/flux1-kontext-dev_ComfyUI) |
| `text_encoders/clip_l.safetensors` | FLUX.1 | [comfyanonymous/flux_text_encoders](https://huggingface.co/comfyanonymous/flux_text_encoders) |
| `text_encoders/t5xxl_fp8_e4m3fn_scaled.safetensors` | FLUX.1 | [comfyanonymous/flux_text_encoders](https://huggingface.co/comfyanonymous/flux_text_encoders) |
| `vae/ae.safetensors` | FLUX.1 | [Comfy-Org/Lumina_Image_2.0_Repackaged](https://huggingface.co/Comfy-Org/Lumina_Image_2.0_Repackaged) |
| `diffusion_models/flux-2-klein-4b.safetensors` | klein | [Comfy-Org/flux2-klein](https://huggingface.co/Comfy-Org/flux2-klein) |
| `text_encoders/qwen_3_4b.safetensors` | klein | [Comfy-Org/flux2-klein](https://huggingface.co/Comfy-Org/flux2-klein) |
| `vae/flux2-vae.safetensors` | klein | [Comfy-Org/flux2-dev](https://huggingface.co/Comfy-Org/flux2-dev) |

Hardware needs depend on the ComfyUI version, precision and offloading settings.
As a planning estimate, use a GPU with about 12 GB of VRAM or more for the
distilled klein 4B presets and 16 GB or more for FLUX.1, plus 32 GB of system
memory. FLUX.1 needs roughly 30 GB of disk space per variant including its
encoders, and klein needs roughly 16 GB. These figures have not been measured
with Character Forge.

## Set up a preset

1. Install or update [ComfyUI](https://github.com/comfyanonymous/ComfyUI), add
   the model files above and start it. The presets use only built-in nodes, but
   older releases may lack some of them or their inputs.
2. In **Studio settings**, set the ComfyUI server URL.
3. Add a workflow, choose a **Bundled preset**, review the name and mappings,
   then save it. Each save creates an independent workflow. Workflows you have
   already imported are unchanged.
4. Select the workflow on a card, or make it the Studio default. A card's own
   workflow choice takes precedence.

The preset JSON files are in
[`backend/app/workflow_presets`](../backend/app/workflow_presets). They follow the
node graphs of the official
[ComfyUI workflow templates](https://github.com/Comfy-Org/workflow_templates).

Before submitting, Character Forge asks the server for its node list and reports
missing nodes, missing model files, missing required inputs, values outside the
server's limits and invalid output nodes. If ComfyUI rejects the submitted
workflow, its node errors are shown on the run. These checks cannot predict
memory errors or image quality.

## Controls and parameter definitions

Cards show only the controls declared by the selected workflow. Every preset
offers **Number of images** (1–4); more images need more memory. Generation
presets also offer width, height and sampling settings where the model uses them;
edit presets derive the output size from the source image. A blank seed creates
a new random seed for each new run. **Retry** reuses the saved seed and
settings.

Choosing another workflow keeps the card's settings. As with hosted models,
settings that the workflow does not support are listed with **Clear
incompatible settings** and block generation until corrected.

Your own workflow JSON can declare the same controls with a `parameters` object.
Each entry needs a matching `param:` mapping:

```json
{
  "mappings": {"prompt": ["6", "text"], "param:seed": ["31", "seed"]},
  "parameters": {
    "seed": {"type": "integer", "minimum": 0, "maximum": 4294967295, "randomize": true}
  }
}
```

Types are `integer`, `number`, `string`, `boolean` and `enum`, with optional
`default`, `minimum`, `maximum`, `values` and `description`. `randomize` applies
to integers only. Mappings without a definition keep working and are set through
the card's advanced JSON.

## Reference roles and edits

Every reference sent with a run needs a mapping, and every mapped image is
required. Character Forge rejects other combinations instead of dropping images.

- Text-to-image presets accept no reference images.
- **Edit image** on a card result sends only that image and your instructions.
  Use a source-edit preset. If the card uses a text-to-image preset, choose a
  replacement workflow in the edit review.
- Child cards in a pipeline receive the parent's selected result as the source.
- A revision from the gallery also sends the card's references. With a character
  reference, use the klein preset that has one. Style and composition references
  need your own workflow.
- References uploaded to a project apply to every card in it. With a character
  reference in the project, ComfyUI cards using a preset without a character
  role are rejected. Keep cards that need different references in separate
  projects, or import a workflow that maps the roles you use.

Cancelling removes a queued ComfyUI job. It does not interrupt a job that is
already running on the server. Gallery images and exports work as they do for
other providers.

## Verification limits

Automated tests use a mocked ComfyUI server. The presets have not been run
against a real ComfyUI installation, GPU or model weights as part of this
repository's checks. Follow the opt-in
[FLUX manual checks](live-model-checks.md#flux-on-comfyui) on your own hardware.
