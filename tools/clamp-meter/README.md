# Handheld Clamp Meter assets

Uses the multi-color XCAF assembly `Handheld_Full_Assembly_Closed.step`. Source CAD files stay outside version control.

From the portfolio root:

```powershell
npm ci --prefix tools/scanner
python tools/export-xcaf-step.py "<source-folder>/Handheld_Full_Assembly_Closed.step" .cache/clamp-meter
node tools/clamp-meter/export.mjs
# With the portfolio running locally, capture the camera-matched poster:
python tools/capture-design-posters.py --title "Handheld Clamp Meter"
```

`tools/export-xcaf-step.py` uses OpenCASCADE (`OCP`) to preserve every XCAF per-face sRGB color and analytic B-Rep surface normal. `export.mjs` applies PBR finishes, splits left/right M3 side screws for symmetric explosion, simplifies dense COTS sub-assemblies with Meshoptimizer, and writes `public/clamp-meter/model.glb.gz`.
