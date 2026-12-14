import { buildGlbFromManifest } from '../lib/build-glb.mjs';

const components = {
  'Solar_Panels_2x220W':      { label: 'Dual 220W solar array',           explode: [0, 0, 360] },
  'PV_Junction_Connectors':   { label: 'PV junction boxes & leads',       explode: [0, 0, 260] },
  'Solar_PV_Cables':          { label: 'Solar array DC power cables',     explode: [0, 80, 140] },
  'Mounting_Frame':           { label: 'Galvanized steel mast & frame',   explode: [0, 0, 0] },
  'Ground_Anchor_Screws_4x':  { label: '4× 25 mm ground anchor screws',   explode: [0, 0, -240] },
  'Battery_12V_150Ah':        { label: '12V 150Ah deep-cycle battery',    explode: [0, 280, -30] },
  'Battery_Power_Cables':     { label: 'Battery DC power cables',         explode: [0, 140, -30] },
  'Control_Box_Bracket':      { label: 'Enclosure mounting bracket',      explode: [0, -140, 0] },
  'EE_Box_Body':              { label: 'Weatherproof control enclosure',  explode: [0, -240, 0] },
  'EE_Box_Door':              { label: 'Hinged enclosure door',           explode: [140, -440, 0] },
  'RaspberryPi_4_MCU':        { label: 'Raspberry Pi 4 telemetry MCU',    explode: [0, -360, 120] },
  'Solar_Charge_Controller':  { label: 'MPPT solar charge controller',    explode: [120, -360, 30] },
  'Inverter_500W':            { label: '500W power inverter',             explode: [-140, -360, 0] },
  'DIN_Breakers_Surge':       { label: 'DIN rail breakers & surge guard', explode: [140, -360, -80] },
  'Cable_Glands_PG11':        { label: 'PG11 waterproof cable glands',    explode: [-60, -240, -140] },
  'MC4_Connectors':           { label: 'MC4 solar power connectors',      explode: [100, -240, -140] },
  'Tiltmeter_Sensor':         { label: 'Subsurface borehole tiltmeter',   explode: [0, -180, -160] },
  'Sensor_Cable_Harness':     { label: 'Armored sensor trunk harness',    explode: [0, -180, -60] },
  'Moisture_Sensor_Housing':  { label: 'Soil moisture sensor housing',    explode: [-120, -220, -80] },
  'Soil_Moisture_Probe':      { label: 'Capacitive soil moisture probe',  explode: [-120, -220, -220] },
  'Borehole_Piezometer':      { label: 'OMEGA PX409 borehole piezometer', explode: [-220, -220, -180] },
};

function refineElectronicsRgb(rgb) {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  if (min > 145 && chroma < 32) return { color: '#ced7db', metalness: 0.84, roughness: 0.22 };
  if (r > 155 && g > 115 && b < 105 && r - b > 55) return { color: '#c8a65a', metalness: 0.82, roughness: 0.24 };
  if (g > r + 22 && g > b + 18) return { color: '#2b6b56', metalness: 0.12, roughness: 0.40 };
  if (b > r + 24 && b > g + 10) return { color: '#2d577c', metalness: 0.14, roughness: 0.38 };
  if (r > g + 40 && r > b + 40) return { color: '#a2463d', metalness: 0.12, roughness: 0.42 };
  if (max < 70) return { color: '#2d373d', metalness: 0.16, roughness: 0.42 };
  return { color: [Math.round(r * 0.88), Math.round(g * 0.90), Math.round(b * 0.91)], metalness: 0.20, roughness: 0.40 };
}

function materialFor(name, rgb) {
  switch (name) {
    case 'Solar_Panels_2x220W': {
      const [r, g, b] = rgb;
      const lum = (r + g + b) / 3;
      if (b > r + 15 || lum < 90) {
        return { color: '#274968', metalness: 0.28, roughness: 0.22 };
      }
      if (lum > 185) {
        return { color: '#d4ddd9', metalness: 0.10, roughness: 0.42 };
      }
      return { color: '#bcc7cc', metalness: 0.78, roughness: 0.28 };
    }
    case 'Mounting_Frame':
    case 'Control_Box_Bracket':
      return { color: '#adbac0', metalness: 0.74, roughness: 0.30 };
    case 'Ground_Anchor_Screws_4x':
      return { color: '#c6d1d6', metalness: 0.84, roughness: 0.24 };
    case 'EE_Box_Body':
    case 'EE_Box_Door': {
      const lum = (rgb[0] + rgb[1] + rgb[2]) / 3;
      return lum < 110
        ? { color: '#45545b', metalness: 0.32, roughness: 0.36 }
        : { color: '#d8e1dd', metalness: 0.08, roughness: 0.40 };
    }
    case 'Battery_12V_150Ah': {
      const [r, g, b] = rgb;
      if (r > g + 45) return { color: '#a84940', metalness: 0.18, roughness: 0.36 };
      if (Math.max(r, g, b) < 75) return { color: '#39464d', metalness: 0.14, roughness: 0.46 };
      return { color: '#5d7179', metalness: 0.12, roughness: 0.44 };
    }
    case 'Battery_Power_Cables':
    case 'Solar_PV_Cables': {
      const [r, g, b] = rgb;
      return r > g + 45
        ? { color: '#b44940', metalness: 0.10, roughness: 0.48 }
        : { color: '#354148', metalness: 0.12, roughness: 0.50 };
    }
    case 'Sensor_Cable_Harness':
      return { color: '#3e4d55', metalness: 0.18, roughness: 0.46 };
    case 'Solar_Charge_Controller': {
      const lum = (rgb[0] + rgb[1] + rgb[2]) / 3;
      return lum < 80
        ? { color: '#273a3d', metalness: 0.18, roughness: 0.20 }
        : { color: '#559184', metalness: 0.16, roughness: 0.38 };
    }
    case 'Inverter_500W': {
      const [r, g, b] = rgb;
      if (r > g + 45) return { color: '#a6473e', metalness: 0.20, roughness: 0.36 };
      if (Math.min(r, g, b) > 150) return { color: '#c0cbd0', metalness: 0.76, roughness: 0.26 };
      return { color: '#6b7e85', metalness: 0.42, roughness: 0.36 };
    }
    case 'DIN_Breakers_Surge': {
      const lum = (rgb[0] + rgb[1] + rgb[2]) / 3;
      return lum > 150
        ? { color: '#cdd6d3', metalness: 0.08, roughness: 0.44 }
        : { color: '#4e636a', metalness: 0.24, roughness: 0.38 };
    }
    case 'Cable_Glands_PG11':
    case 'MC4_Connectors':
    case 'PV_Junction_Connectors':
      return { color: '#4c5c63', metalness: 0.20, roughness: 0.42 };
    case 'Tiltmeter_Sensor':
      return { color: '#559184', metalness: 0.28, roughness: 0.34 };
    case 'Moisture_Sensor_Housing':
      return { color: '#d0dad6', metalness: 0.08, roughness: 0.42 };
    case 'Soil_Moisture_Probe':
      return { color: '#2f725c', metalness: 0.16, roughness: 0.36 };
    case 'Borehole_Piezometer':
      return { color: '#cfd9dd', metalness: 0.86, roughness: 0.20 };
    case 'RaspberryPi_4_MCU':
      return refineElectronicsRgb(rgb);
    default:
      return refineElectronicsRgb(rgb);
  }
}

function simplifyFor(name, isCots) {
  if (/Mounting_Frame/.test(name)) {
    return { minTris: 4000, ratio: 0.06, error: 0.008 };
  }
  if (/Inverter_500W|PV_Junction_Connectors/.test(name)) {
    return { minTris: 1000, ratio: 0.08, error: 0.008 };
  }
  if (/Borehole_Piezometer/.test(name)) {
    return { minTris: 800, ratio: 0.08, error: 0.006 };
  }
  if (/RaspberryPi_4_MCU/.test(name)) {
    return { minTris: 400, ratio: 0.08, error: 0.008 };
  }
  if (/MC4_Connectors|Cable_Glands_PG11|DIN_Breakers_Surge|Tiltmeter_Sensor|Sensor_Cable_Harness|Solar_PV_Cables|Battery_Power_Cables/.test(name)) {
    return { minTris: 600, ratio: 0.18, error: 0.005 };
  }
  if (isCots) {
    return { minTris: 500, ratio: 0.22, error: 0.004 };
  }
  return { minTris: 2500, ratio: 0.45, error: 0.002 };
}

const cacheDir = process.argv[2] || '.cache/geosafe-node';
const outFile = process.argv[3] || 'public/geosafe-node/model.glb.gz';

// Ground surface datum sits at Z = -25 mm; deepest buried tip is Tiltmeter anchor at Z = -748.6 mm.
await buildGlbFromManifest({
  cacheDir,
  outFile,
  modelName: 'GeoSafe Monitoring Node',
  yawDeg: 180,
  groundOffsetMm: 723.6,
  components,
  materialFor,
  simplifyFor,
});
