import { buildGlbFromManifest, splitMeshByAxis } from '../lib/build-glb.mjs';

const components = {
  '01_Housing':         { label: 'Rear housing',             explode: [0, 0, -22] },
  '02_Cover':           { label: 'Front cover',              explode: [0, 0, 86] },
  '03_Trigger_Lever':   { label: 'Trigger lever',            explode: [-36, 10, 32] },
  '04_Leaf_Spring':     { label: 'Compliant leaf spring',    explode: [-24, 0, 42] },
  '05_Current_Sensor':  { label: 'Split-core current sensor', explode: [0, 30, 22] },
  '06_TSIM7000G':       { label: 'LILYGO T-SIM7000G MCU',    explode: [10, 0, 14] },
  '07_ADS1115':         { label: 'ADS1115 16-bit ADC',       explode: [-10, 6, 14] },
  '08_LCD_16x2':        { label: '16×2 I2C LCD display',     explode: [0, 0, 52] },
  '09_LM2596_Buck':     { label: 'LM2596 buck converter',    explode: [-10, 0, 14] },
  '10_MT3608_Boost':    { label: 'MT3608 boost converter',   explode: [-10, 2, 14] },
  '11_Battery_3x18650': { label: '3× 18650 battery pack',    explode: [0, -10, 42] },
  '12_BMS_3S_20A':      { label: '3S 20A BMS board',         explode: [8, -6, 12] },
  '13_USBC_Charger':    { label: 'USB-C 3S boost charger',   explode: [0, -22, 10] },
  '14_Rocker_Switch':   { label: 'Power rocker switch',      explode: [26, 0, 12] },
  '15_Buzzer_12mm':     { label: 'Active buzzer',            explode: [14, 12, 48] },
};

function refineCotsFinish(name, rgb) {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;

  // Battery holder body vs spring steel contacts
  if (/11_Battery_3x18650/.test(name)) {
    return min > 140
      ? { color: '#ced7db', metalness: 0.84, roughness: 0.22 }
      : { color: '#9ba7ac', metalness: 0.08, roughness: 0.46 };
  }
  // Recessed LCD glass
  if (/08_LCD_16x2/.test(name) && min > 110 && chroma < 30) {
    return { color: '#2b4448', metalness: 0.18, roughness: 0.18 };
  }
  if (min > 140 && chroma < 32) {
    return { color: '#cdd6da', metalness: 0.84, roughness: 0.22 };
  }
  if (r > 155 && g > 115 && b < 105 && r - b > 55) {
    return { color: '#c8a65a', metalness: 0.82, roughness: 0.24 };
  }
  if (g > r + 24 && g > b + 20) {
    return { color: '#2b6b56', metalness: 0.12, roughness: 0.4 };
  }
  if (b > r + 28 && b > g + 10) {
    return { color: '#2b557c', metalness: 0.14, roughness: 0.38 };
  }
  if (r > g + 45 && r > b + 45) {
    return { color: '#a1433a', metalness: 0.12, roughness: 0.4 };
  }
  if (max < 75) {
    return { color: '#2a3339', metalness: 0.14, roughness: 0.4 };
  }
  return { color: [Math.round(r * 0.88), Math.round(g * 0.9), Math.round(b * 0.91)], metalness: 0.16, roughness: 0.44 };
}

function materialFor(name, rgb) {
  // Ground stainless M3 side fasteners
  if (/16_M3_Side_Screws/.test(name)) {
    return { color: '#d0d9dd', metalness: 0.88, roughness: 0.2 };
  }
  // Cool satin titanium-slate lower ergonomic grip housing (reads clearly on dark canvas)
  if (/^01_Housing/.test(name)) {
    return { color: '#7a8a90', metalness: 0.16, roughness: 0.46 };
  }
  // Crisp clinical lab porcelain-white front faceplate
  if (/^02_Cover/.test(name)) {
    return { color: '#d4ddd9', metalness: 0.04, roughness: 0.44 };
  }
  // Refined lab sage-teal thumb trigger lever
  if (/^03_Trigger_Lever/.test(name)) {
    return { color: '#559184', metalness: 0.14, roughness: 0.38 };
  }
  // Slightly deeper anodized teal-slate compliant J-arch leaf spring
  if (/^04_Leaf_Spring/.test(name)) {
    return { color: '#3d7068', metalness: 0.18, roughness: 0.4 };
  }
  // Split-core transformer jaw: matte slate shroud + machined steel core faces
  if (/^05_Current_Sensor/.test(name)) {
    const lum = (rgb[0] + rgb[1] + rgb[2]) / 3;
    return lum > 110
      ? { color: '#bcc6cc', metalness: 0.82, roughness: 0.24 }
      : { color: '#424e54', metalness: 0.16, roughness: 0.44 };
  }
  return refineCotsFinish(name, rgb);
}

function simplifyFor(name, isCots) {
  if (/06_TSIM7000G|08_LCD_16x2|09_LM2596_Buck|11_Battery_3x18650|12_BMS_3S_20A|13_USBC_Charger/.test(name)) {
    return { minTris: 500, ratio: 0.14, error: 0.004 };
  }
  if (isCots) return { minTris: 600, ratio: 0.22, error: 0.0032 };
  return { minTris: 4000, ratio: 0.55, error: 0.0006 };
}

function splitComponent(comp, rawMeshes) {
  if (comp.name !== '16_M3_Side_Screws') return null;
  const left = [];
  const right = [];
  for (const m of rawMeshes) {
    const [lo, hi] = splitMeshByAxis(m.positions, m.normals, m.indices, 0, 0);
    if (lo) left.push({ rgb: m.rgb, ...lo });
    if (hi) right.push({ rgb: m.rgb, ...hi });
  }
  const result = [];
  if (left.length) result.push({ name: '16_M3_Side_Screws_Left', label: 'M3 side screws (left)', explode: [-24, 0, 0], meshes: left });
  if (right.length) result.push({ name: '16_M3_Side_Screws_Right', label: 'M3 side screws (right)', explode: [24, 0, 0], meshes: right });
  return result;
}

const cacheDir = process.argv[2] || '.cache/clamp-meter';
const outFile = process.argv[3] || 'public/clamp-meter/model.glb.gz';

await buildGlbFromManifest({
  cacheDir,
  outFile,
  modelName: 'Handheld Clamp Meter',
  yawDeg: -95,
  components,
  materialFor,
  simplifyFor,
  splitComponent,
});
