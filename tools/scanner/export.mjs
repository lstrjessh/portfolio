import { buildGlbFromManifest } from '../lib/build-glb.mjs';

const components = {
  '01A_Base_Rear_Z':                 { label: 'Rear Z-axis base pod',           explode: [0, -52, -16] },
  '01B_Base_Middle_Elec':            { label: 'Middle electronics pod',         explode: [0, 0, -16] },
  '01C_Base_Front_Table':            { label: 'Front turntable pod',            explode: [0, 52, -16] },
  '02A_Deck_Rear_Z':                 { label: 'Rear Z-axis deck',               explode: [0, -52, 52] },
  '02B_Deck_Middle_Lid':             { label: 'Middle inspection lid',          explode: [0, 0, 56] },
  '02C_Deck_Front_Podium':           { label: 'Front podium deck',              explode: [0, 52, 52] },
  '03_Scanner_Console_Bezel':        { label: 'Console bezel',                  explode: [-48, 0, 14] },
  '04_Scanner_Z_Carriage':           { label: 'Z-axis carriage',                explode: [0, -24, 96] },
  '05_Scanner_Top_Bridge':           { label: 'Top bridge',                     explode: [0, -52, 138] },
  '06_Scanner_Limit_Bracket':        { label: 'Limit switch bracket',           explode: [-28, -52, 72] },
  '07_Motor_Clamp_Rear':             { label: 'Rear motor clamp plate',         explode: [0, -52, 26] },
  '07_Motor_Clamp_Front':            { label: 'Front motor clamp plate',        explode: [0, 52, 26] },
  '08_Turntable':                    { label: 'Turntable platter',              explode: [0, 52, 92] },
  '09_Rear_Z_Motor':                 { label: 'Z-axis NEMA-17 stepper',         explode: [0, -52, 4] },
  '10_Front_Table_Motor':            { label: 'Turntable NEMA-17 stepper',      explode: [0, 52, 4] },
  '11_Coupling':                     { label: 'Flexible shaft coupler',         explode: [0, -52, 70] },
  '12_T8_LeadScrew':                 { label: 'T8 lead screw',                  explode: [0, -52, 108] },
  '13_T8_LeadScrew_Nut':             { label: 'Lead screw brass nut',           explode: [0, -28, 92] },
  '14_Guide_Rods_2x':                { label: 'Linear guide rods',              explode: [0, -52, 84] },
  '15_LM8UU_Left':                   { label: 'Linear bearing (left)',          explode: [-18, -36, 90] },
  '15_LM8UU_Right':                  { label: 'Linear bearing (right)',         explode: [18, -36, 90] },
  '16_VL53L1X_ToF':                  { label: 'VL53L1X ToF sensor',             explode: [0, -4, 96] },
  '17_Z_Limit_Switch':               { label: 'Z-home limit switch',            explode: [-42, -52, 78] },
  '18_LCD_16x2':                     { label: '16×2 I2C LCD display',           explode: [-32, 0, 8] },
  '19_Buttons_HOME_SCAN':            { label: 'Home and scan buttons',          explode: [-38, 0, 10] },
  '20_Universal_40x60_PCB_Centered': { label: 'Controller PCB (ESP32 + TMC2208)', explode: [14, 0, 18] },
  '21_LM2596S_12V_5V_Buck':          { label: 'LM2596S buck converter',         explode: [-12, 0, 18] },
  '22_DC_12V_Barrel_Jack':           { label: '12V DC barrel jack',             explode: [0, -76, -6] },
};

function refineCotsFinish(rgb) {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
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
    return { color: '#2c557a', metalness: 0.14, roughness: 0.38 };
  }
  if (max < 75) {
    return { color: '#2b343a', metalness: 0.16, roughness: 0.4 };
  }
  return { color: [Math.round(r * 0.88), Math.round(g * 0.9), Math.round(b * 0.91)], metalness: 0.16, roughness: 0.42 };
}

function materialFor(name, rgb) {
  // Ground stainless linear motion hardware
  if (/12_T8_LeadScrew$|14_Guide_Rods|11_Coupling|15_LM8UU/.test(name)) {
    return { color: '#d0d9dd', metalness: 0.88, roughness: 0.2 };
  }
  // Machined brass lead-screw nut
  if (/13_T8_LeadScrew_Nut/.test(name)) {
    return { color: '#c4a460', metalness: 0.84, roughness: 0.24 };
  }
  // NEMA-17 steppers: slate-graphite stator + brushed aluminum end-bells
  if (/09_Rear_Z_Motor|10_Front_Table_Motor/.test(name)) {
    const bright = Math.min(...rgb) > 110;
    return bright
      ? { color: '#c4cdd2', metalness: 0.82, roughness: 0.24 }
      : { color: '#3a444b', metalness: 0.32, roughness: 0.4 };
  }
  // Brushed satin aluminum optical rotary stage
  if (/^08_Turntable/.test(name)) {
    return { color: '#c4ced0', metalness: 0.42, roughness: 0.32 };
  }
  // Clinical lab ceramic / light porcelain modular base pods
  if (/^01[ABC]_/.test(name)) {
    return { color: name === '01B_Base_Middle_Elec' ? '#c1cecb' : '#cfd9d6', metalness: 0.04, roughness: 0.46 };
  }
  // Satin anodized titanium-silver top decks & crown bridge
  if (/^02[ABC]_|^05_Scanner_Top_Bridge/.test(name)) {
    return { color: name === '02B_Deck_Middle_Lid' ? '#a7b7b6' : '#9aaab0', metalness: 0.28, roughness: 0.36 };
  }
  // Precision anodized lab sage-teal functional accents (carriage, console bezel, limit pod, motor clamps)
  if (/^0[3467]_/.test(name)) {
    return { color: '#5b9488', metalness: 0.16, roughness: 0.36 };
  }
  // Recessed dark slate-teal LCD glass
  if (/^18_LCD_16x2/.test(name)) {
    const [r, g, b] = rgb;
    const isLightGrey = Math.min(r, g, b) > 110 && Math.max(r, g, b) - Math.min(r, g, b) < 30;
    if (isLightGrey) return { color: '#2b4346', metalness: 0.18, roughness: 0.18 };
  }
  return refineCotsFinish(rgb);
}

function simplifyFor(name, isCots) {
  if (/18_LCD_16x2/.test(name)) return { minTris: 500, ratio: 0.14, error: 0.004 };
  if (/12_T8_LeadScrew$|09_Rear_Z_Motor|10_Front_Table_Motor|11_Coupling/.test(name)) {
    return { minTris: 800, ratio: 0.18, error: 0.0032 };
  }
  if (isCots) return { minTris: 800, ratio: 0.25, error: 0.003 };
  return { minTris: 4000, ratio: 0.55, error: 0.0006 };
}

const cacheDir = process.argv[2] || '.cache/scanner-v2';
const outFile = process.argv[3] || 'public/scanner/model.glb.gz';

await buildGlbFromManifest({
  cacheDir,
  outFile,
  modelName: 'Modular 3D ToF Scanner',
  yawDeg: -90,
  exclude: ['23_Internal_Wiring'],
  components,
  materialFor,
  simplifyFor,
});
