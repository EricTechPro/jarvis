# Preparing the Windows and Linux speech model mirror

## Notice to include with the files

[NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3)
by NVIDIA, [ONNX export by istupakov](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/tree/96a516af41686ac16739edcdf3f3292d8cab5789).
The export includes the quantized INT8 encoder and joint decoder.
The exporter generated the vocabulary from NVIDIA's tokenizer and appended the blank token.
Jarvis mirrors these three files unchanged under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
They come without warranty. See [section 5 of the license](https://creativecommons.org/licenses/by/4.0/legalcode.en#s5).

## Scope of redistribution

NVIDIA's model card specifies CC BY 4.0. The
[pinned export card](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/blob/96a516af41686ac16739edcdf3f3292d8cab5789/README.md)
declares the same license and shows how it writes `vocab.txt` from the model.
[Sections 2 and 3](https://creativecommons.org/licenses/by/4.0/legalcode.en)
allow redistribution with attribution. Keep the notice above with the download,
link it from the model download page, and retain the source and license links.
Do not impose extra restrictions. Recheck rights before changing the export or vocabulary.

## Stage and verify

From `showcase/tauri/sidecar` with Node 24 or later, run this in a POSIX shell.
It creates a fresh directory outside the checkout and uses the app's size and
SHA-256 checks. It prints the directory and allowed files only after all three pass.

```sh
scratch=$(mktemp -d) || exit 1
HOME="$scratch" JARVIS_DATA_DIR="$scratch/data" node --input-type=module <<'JS'
import { MODEL, downloadModel } from './voicemodel.mjs';
import { join } from 'node:path';
const dir = join(process.env.JARVIS_DATA_DIR, MODEL.id);
await downloadModel(dir, { model: { ...MODEL, mirror: undefined } });
console.log(dir);
for (const { name, size, sha256 } of MODEL.files) console.log(name, size, sha256);
JS
```

Stop on any error. Keep the staged files out of git. Before any approved upload,
compare the staged bytes again against the printed sizes and hashes.
Only the two listed ONNX files and `vocab.txt` belong with the notice.
Exclude `ready.json` and partial files.

## Separate publication and cutover

1. Leave publication for separate approval. Keep the existing pinned source active.
2. After publication, repeat the check in a fresh directory with `base` set to the
   immutable HTTPS mirror directory ending in a slash and `mirror` still undefined.
   This prevents fallback from hiding a missing or corrupt upload. Check that a
   range request resumes and the notice is available to users.
3. Only then add that URL as `MODEL.mirror` in a reviewed change. Keep `base`,
   the model ID, sizes and hashes unchanged. If the mirror fails, Jarvis tries
   the pinned upstream file. Remove `mirror` to roll back without invalidating local copies.
