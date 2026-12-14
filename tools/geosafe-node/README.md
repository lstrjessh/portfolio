# GeoSafe Monitoring Node assets

Combines the 7 source STEP files from `Geosafe Node - Landslide and Earthquake` into a unified solar-powered landslide & earthquake monitoring station. Source CAD files stay outside version control.

From the portfolio root:

```powershell
npm ci --prefix tools/scanner
python tools/geosafe-node/extract.py "<source-folder>" .cache/geosafe-node
node tools/geosafe-node/export.mjs
# With the portfolio running locally, capture the camera-matched poster:
python tools/capture-design-posters.py --title "GeoSafe Monitoring Node"
```

`tools/geosafe-node/extract.py` preserves all solar, battery, and sensor wiring, aligns the 4 ground anchor drill screws to the solar mast's cross-base feet, mounts the Raspberry Pi 4 inside the open weatherproof enclosure, splits the hinged enclosure door for kinematics, routes the buried tiltmeter trunk into PG11 Gland #2, and connects the borehole piezometer and soil moisture sensor end-to-end below the ground-surface datum (`Z = -25 mm`). `tools/geosafe-node/export.mjs` applies clinical ceramic / anodized steel / sage-teal finishes, simplifies dense COTS sub-assemblies with Meshoptimizer, and writes `public/geosafe-node/model.glb.gz`.
