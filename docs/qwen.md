# Qwen generation and editing

Character Forge runs open-weight Qwen image models through **your own ComfyUI
server**. It needs no hosted API credentials and does not include ComfyUI or
model weights, or download them. Prompts and mapped reference images go only to
the ComfyUI server URL. The default is `http://127.0.0.1:8188` (or `COMFYUI_URL`
if set). They leave your computer only if you point that URL at another machine,
or your ComfyUI installation uses custom nodes that do so. The card editor shows
the destination. Writing assistance is configured separately and may use a
hosted service.

## Checkpoints and licenses

| Bundled preset | Operation | Images, in order |
| --- | --- | --- |
| Qwen-Image-2512 text to image | Generate | None |
| Qwen-Image-Edit-2511 source edit | Edit | Source |
| Qwen-Image-Edit-2511 edit with character reference | Edit | Source, character |
| Qwen-Image-Edit-2511 edit with two character references | Edit | Source, character 1, character 2 |

[Qwen-Image-2512](https://huggingface.co/Qwen/Qwen-Image-2512) and
[Qwen-Image-Edit-2511](https://huggingface.co/Qwen/Qwen-Image-Edit-2511) are
published under Apache-2.0. Check the model pages before use, since terms can
change.

Other Qwen releases have no preset. Older Qwen-Image and Qwen-Image-Edit
checkpoints can be imported as your own API-format workflows.
[Qwen-Image-2.1](https://huggingface.co/Qwen/Qwen-Image-2.1) has a separate
[license](https://huggingface.co/Qwen/Qwen-Image-2.1/blob/main/LICENSE) that
restricts commercial use, and it has not been checked with Character Forge.
Hosted-only Qwen models are not supported.

## Runtime and hardware

The supported runtime is a current release of
[ComfyUI](https://github.com/comfyanonymous/ComfyUI). The presets use only
built-in nodes. Other runtimes, such as Diffusers or DiffSynth-Studio, are not
supported.

Each model needs about 28 GB of disk space with its text encoder and VAE, or
about 47 GB for both. As a planning estimate, use a GPU with 24 GB of VRAM and
at least 32 GB of system memory. Smaller GPUs depend on ComfyUI offloading and
can be much slower or run out of memory. These figures have not been measured
with Character Forge.

## Install the weights

Download each file into the matching folder under `ComfyUI/models/`, keeping its
name, then restart ComfyUI or refresh its model list.

| File under `models/` | Used by | Size | Download |
| --- | --- | --- | --- |
| `diffusion_models/qwen_image_2512_fp8_e4m3fn.safetensors` | Generation | 19 GB | [file](https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_2512_fp8_e4m3fn.safetensors) |
| `diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors` | Editing | 19 GB | [file](https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors) |
| `text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors` | Both | 8.7 GB | [file](https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors) |
| `vae/qwen_image_vae.safetensors` | Both | 0.25 GB | [file](https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/vae/qwen_image_vae.safetensors) |

If your filenames or precision differ, export your own API-format workflow from
ComfyUI and import that instead.

## Set up a preset

1. Install or update ComfyUI, add the model files and start it.
2. In **Studio settings**, set the ComfyUI server URL.
3. Add a workflow, choose a **Bundled preset**, review it and save. Each save
   creates an independent workflow.
4. Select the workflow on a card, or make it the Studio default. A card's own
   choice takes precedence.

The preset files are the reproducible workflow graphs and mappings:
[`backend/app/workflow_presets/qwen-*.json`](../backend/app/workflow_presets).
They follow the official
[ComfyUI workflow templates](https://github.com/Comfy-Org/workflow_templates)
without the optional speed-up LoRAs.

## Controls, sizes and references

Generation offers width, height, steps, CFG and seed. Width and height accept
928, 1056, 1104, 1328, 1472, 1584 or 1664 pixels. Use the pairs recommended for
the model: 1328×1328, 1664×928, 928×1664, 1472×1104, 1104×1472, 1584×1056 or
1056×1584. Other pairs are accepted but may reduce quality. Edits offer steps,
CFG and seed, and take their output size from the source image. A blank seed
creates a new random seed for each new run. **Retry** reuses the saved workflow,
ordered references, settings and seed.

Every mapped image is required and every supplied reference needs a mapping, so
choose the preset that matches the images on the card. Text-to-image accepts no
references, and editing accepts at most three images. The edit model sees them
as Picture 1 (the source), Picture 2 and Picture 3. The character presets add a
short instruction saying which pictures are character references, ahead of your
prompt. Style and composition references need your own workflow. References
uploaded to a project apply to all its cards, so a project-wide character
reference makes cards using a preset without that role fail to submit.

To edit another card's result, set this card's input to that card and start it
with **Run all**, which supplies the parent's selected result
as the source. Running the dependent card on its own does not, so the card shows
a note about image mappings and its **Regenerate** action stays disabled.

## Errors and cancellation

Before uploading anything, Character Forge asks ComfyUI for its node list and
reports missing nodes, missing model files and values outside the server's
limits on the run. For a missing file, install it from the table above and retry.
If ComfyUI runs out of memory during a run, the run says so: close other GPU
applications, use ComfyUI's low-memory options, choose smaller dimensions or
import a workflow with smaller weights. Cancelling removes a queued ComfyUI job
but does not interrupt one already running on the server.

## Verification limits

Automated tests use a mocked ComfyUI server. The presets have not been run
against a real ComfyUI installation, GPU or model weights, so image quality,
multilingual text rendering, character consistency, memory use and timing are
unverified. Follow the opt-in [Qwen manual checks](live-model-checks.md#qwen-on-comfyui)
on your own hardware.
