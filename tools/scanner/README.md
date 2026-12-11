# Scanner assets

Uses the redesigned modular 3-body XCAF assembly `Scanner_Modular_Full_Assembly.step`. Source CAD files stay outside version control.

From the portfolio root:

```powershell
npm ci --prefix tools/scanner
python tools/export-xcaf-step.py "<source-folder>/Scanner_Modular_Full_Assembly.step" .cache/scanner-v2
node tools/scanner/export.mjs
# With the portfolio running locally, capture the camera-matched poster:
python tools/capture-design-posters.py --title "3D Scanner"
```

`tools/export-xcaf-step.py` uses OpenCASCADE (`OCP`) to preserve every XCAF per-face sRGB color and analytic B-Rep surface normal. `tools/scanner/export.mjs` excludes the internal wire harness, assigns component labels, applies the clinical lab ceramic/titanium/sage-teal PBR materials, adds exploded offsets for all three interlocking pods and the Z-axis carriage, simplifies dense COTS parts with Meshoptimizer, and writes `public/scanner/model.glb.gz`. `tools/scanner/restyle-v1.mjs` optimizes and applies a matching finish to the original v1 assembly (`public/scanner/model-v1.glb.gz`).

Output: `public/scanner/default-view.webp`, `default-view-v1.webp`, `model.glb.gz`, and `model-v1.glb.gz`.
