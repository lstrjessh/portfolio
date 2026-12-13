# Auto-Sealing SmartBin assets

Uses the multi-color XCAF assembly `SmartBin_Full_Assembly.step`. Source CAD files stay outside version control.

From the portfolio root:

```powershell
npm ci --prefix tools/scanner
python tools/export-xcaf-step.py "<source-folder>/SmartBin_Full_Assembly.step" .cache/smartbin --depth 2 --lin-defl 0.25 --ang-defl 0.16 --cots-lin-defl 0.30 --cots-ang-defl 0.20
node tools/smartbin/export.mjs
# With the portfolio running locally, capture the camera-matched poster:
python tools/capture-design-posters.py --title "Auto-Sealing SmartBin"
```

`tools/export-xcaf-step.py --depth 2` extracts every mechanical and electronic leaf sub-part with analytic B-Rep surface normals. `tools/smartbin/export.mjs` excludes the four internal wire harnesses, groups sub-parts into 18 logical assembly components, applies the clinical ceramic / satin titanium / sage-teal PBR finish, assigns exploded-view vectors, and writes `public/smartbin/model.glb.gz`.
