import { buildGlbFromManifest } from '../lib/build-glb.mjs';

const exclude = [
  'Wire_12V_Power',
  'Wire_Blower_PWM',
  'Wire_Front_I2C',
  'Wire_FillToF_I2C',
];

const components = {
  '01_Main_Bin_Body':        { label: 'Main bin chassis',              explode: [0, 0, 0] },
  '02_Vacuum_Floor_Grille':  { label: 'Vacuum floor grille',           explode: [0, 620, -20] },
  '03_Sealer_Collar':        { label: 'Sealer mechanism collar',       explode: [0, 0, 360] },
  '04_Refill_Bag_Cartridge': { label: 'Refill bag cartridge',          explode: [0, 0, 510] },
  '05_Hollow_Bag_Liner':     { label: 'Tubular bag liner',             explode: [0, 0, 160] },

  // Dual sealer arms with integrated heater bar & silicone anvil pad
  '06_Sealer_Arm_Heater_L':  { group: '06_Sealer_Arm_L', label: 'Left sealer arm (heater)', explode: [-240, 0, 360] },
  'Impulse_Heater_Bar':      { group: '06_Sealer_Arm_L' },
  '07_Sealer_Arm_Anvil_R':   { group: '07_Sealer_Arm_R', label: 'Right sealer arm (anvil)', explode: [240, 0, 360] },
  'Silicone_Anvil_Pad':      { group: '07_Sealer_Arm_R' },

  '08_Motorized_Top_Lid':    { label: 'Motorized top lid',             explode: [0, 0, 660] },

  // 4x industrial swivel casters
  'Caster_Plates':           { group: '09_Swivel_Casters', label: 'Swivel casters (4×)', explode: [0, 0, -160] },
  'Caster_Forks':            { group: '09_Swivel_Casters' },
  'Caster_Hubs':             { group: '09_Swivel_Casters' },
  'Caster_Tires':            { group: '09_Swivel_Casters' },

  // Sealer linear rails, T8 lead screws & 12V drive motors
  'Sealer_Guide_Rails':      { group: '10_Sealer_Rails_T8', label: 'Sealer guide rails & T8 screws', explode: [0, 0, 260] },
  'Sealer_T8_Screws':        { group: '10_Sealer_Rails_T8' },
  'Sealer_12V_Motors':       { label: '12V sealer & lid gearmotors',   explode: [-140, -140, 260] },

  // Lower rear vacuum & power bay
  'Vacuum_Blower_Shell':     { group: '11_Vacuum_Blower', label: '12V vacuum blower fan', explode: [-110, -240, -60] },
  'Vacuum_Blower_Rotor':     { group: '11_Vacuum_Blower' },
  'Carbon_Odor_Filter':      { label: 'Activated carbon odor filter',  explode: [-110, -340, -60] },
  'Battery_12V_LiFePO4':     { label: '12V LiFePO4 battery pack',      explode: [120, -240, -60] },

  // Rear collar controller PCB (ESP32-S3 + motor drivers + MOSFETs)
  'Ctrl_Main_PCB':           { group: '12_Control_PCB', label: 'ESP32-S3 controller PCB', explode: [0, -220, 360] },
  'ESP32_S3_PCB':            { group: '12_Control_PCB' },
  'ESP32_S3_USBC':           { group: '12_Control_PCB' },
  'ESP32_S3_IC':             { group: '12_Control_PCB' },
  'ESP32_S3_ANT':            { group: '12_Control_PCB' },
  'Ctrl_MOSFET_Heatsinks':   { group: '12_Control_PCB' },
  'Ctrl_Drivers_Buck':       { group: '12_Control_PCB' },

  // Front ergonomic UI bezel (1.3" OLED + proximity VL53L1X + illuminated SEAL switch)
  'OLED_13_PCB':             { group: '13_Front_UI_Bezel', label: '1.3" OLED & proximity ToF', explode: [0, 160, 380] },
  'OLED_13_Glass':           { group: '13_Front_UI_Bezel' },
  'OLED_13_Screen':          { group: '13_Front_UI_Bezel' },
  'ToF_Prox_PCB':            { group: '13_Front_UI_Bezel' },
  'ToF_Prox_Lens':           { group: '13_Front_UI_Bezel' },

  'Seal_Button_Cap':         { group: '14_Seal_Button', label: 'Manual seal tactile switch', explode: [30, 190, 390] },
  'Seal_Button_Halo':        { group: '14_Seal_Button' },

  // Under-lid fill-level VL53L1X ToF sensor
  'ToF_Fill_PCB':            { group: '15_Fill_Level_ToF', label: 'Fill-level VL53L1X ToF sensor', explode: [0, 0, 610] },
  'ToF_Fill_Lens':           { group: '15_Fill_Level_ToF' },
};

function materialFor(name) {
  switch (name) {
    // Primary sculpted chassis & hinged lid
    case '01_Main_Bin_Body':
      return { color: '#d8e1dd', metalness: 0.04, roughness: 0.42 };
    case '08_Motorized_Top_Lid':
      return { color: '#b7c4c6', metalness: 0.24, roughness: 0.34 };
    case '03_Sealer_Collar':
      return { color: '#687b82', metalness: 0.20, roughness: 0.40 };
    case '02_Vacuum_Floor_Grille':
      return { color: '#798b91', metalness: 0.26, roughness: 0.38 };

    // Signature lab sage-teal cartridge & translucent frosted HDPE liner
    case '04_Refill_Bag_Cartridge':
      return { color: '#559184', metalness: 0.14, roughness: 0.38 };
    case '05_Hollow_Bag_Liner':
      return { color: '#8ac2b1', metalness: 0.02, roughness: 0.36, transparent: true, opacity: 0.72 };

    // Sealer arms & active sealing faces
    case '06_Sealer_Arm_Heater_L':
    case '07_Sealer_Arm_Anvil_R':
      return { color: '#b8c5ca', metalness: 0.72, roughness: 0.28 };
    case 'Impulse_Heater_Bar':
      return { color: '#c89c54', metalness: 0.82, roughness: 0.24 };
    case 'Silicone_Anvil_Pad':
      return { color: '#427e72', metalness: 0.08, roughness: 0.48 };

    // 4x industrial swivel casters
    case 'Caster_Plates':
      return { color: '#c2ccd0', metalness: 0.84, roughness: 0.24 };
    case 'Caster_Forks':
      return { color: '#adb8be', metalness: 0.82, roughness: 0.26 };
    case 'Caster_Hubs':
      return { color: '#d2dce0', metalness: 0.86, roughness: 0.22 };
    case 'Caster_Tires':
      return { color: '#343f45', metalness: 0.06, roughness: 0.62 };

    // Linear motion & drive hardware
    case 'Sealer_Guide_Rails':
      return { color: '#d2dce0', metalness: 0.88, roughness: 0.18 };
    case 'Sealer_T8_Screws':
      return { color: '#bcc8cd', metalness: 0.86, roughness: 0.22 };
    case 'Sealer_12V_Motors':
      return { color: '#414d54', metalness: 0.36, roughness: 0.38 };

    // Vacuum blower, carbon filter & LiFePO4 battery
    case 'Vacuum_Blower_Shell':
      return { color: '#3d4950', metalness: 0.16, roughness: 0.42 };
    case 'Vacuum_Blower_Rotor':
      return { color: '#8b9aa0', metalness: 0.42, roughness: 0.34 };
    case 'Carbon_Odor_Filter':
      return { color: '#30383d', metalness: 0.05, roughness: 0.78 };
    case 'Battery_12V_LiFePO4':
      return { color: '#36688f', metalness: 0.14, roughness: 0.36 };

    // Controller PCB & ESP32-S3
    case 'Ctrl_Main_PCB':
      return { color: '#2b6b56', metalness: 0.12, roughness: 0.40 };
    case 'ESP32_S3_PCB':
    case 'ESP32_S3_IC':
    case 'Ctrl_Drivers_Buck':
      return { color: '#2d363c', metalness: 0.16, roughness: 0.40 };
    case 'ESP32_S3_USBC':
      return { color: '#d0d9dd', metalness: 0.86, roughness: 0.20 };
    case 'ESP32_S3_ANT':
      return { color: '#b35444', metalness: 0.14, roughness: 0.38 };
    case 'Ctrl_MOSFET_Heatsinks':
      return { color: '#4b8594', metalness: 0.76, roughness: 0.26 };

    // Front UI bezel & dual ToF sensors
    case 'OLED_13_PCB':
      return { color: '#2c557a', metalness: 0.14, roughness: 0.38 };
    case 'OLED_13_Glass':
      return { color: '#1b282d', metalness: 0.22, roughness: 0.14 };
    case 'OLED_13_Screen':
      return { color: '#8fdac0', metalness: 0.05, roughness: 0.28 };
    case 'ToF_Prox_PCB':
    case 'ToF_Fill_PCB':
      return { color: '#6c4a78', metalness: 0.14, roughness: 0.38 };
    case 'ToF_Prox_Lens':
    case 'ToF_Fill_Lens':
      return { color: '#1e292e', metalness: 0.25, roughness: 0.14 };
    case 'Seal_Button_Cap':
      return { color: '#414e55', metalness: 0.45, roughness: 0.30 };
    case 'Seal_Button_Halo':
      return { color: '#92e2c4', metalness: 0.10, roughness: 0.24 };

    default:
      return { color: '#9aaab0', metalness: 0.20, roughness: 0.40 };
  }
}

function simplifyFor(name, isCots) {
  if (/02_Vacuum_Floor_Grille/.test(name)) {
    return { minTris: 4000, ratio: 0.55, error: 0.0012 };
  }
  if (/09_Swivel_Casters/.test(name)) {
    return { minTris: 1500, ratio: 0.45, error: 0.002 };
  }
  if (isCots) {
    return { minTris: 1000, ratio: 0.55, error: 0.002 };
  }
  return { minTris: 5000, ratio: 0.7, error: 0.0008 };
}

const cacheDir = process.argv[2] || '.cache/smartbin';
const outFile = process.argv[3] || 'public/smartbin/model.glb.gz';

await buildGlbFromManifest({
  cacheDir,
  outFile,
  modelName: 'Auto-Sealing SmartBin',
  yawDeg: 0,
  exclude,
  components,
  materialFor,
  simplifyFor,
});
