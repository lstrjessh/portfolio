export type DesignSpecs = {
  rev: string;
  parts: number;
  envelope: string;
};

export type DesignVersion = {
  label: string;
  image: string;
  model: string;
  alt: string;
  filename: string;
  specs: DesignSpecs;
};

export type DesignItem = {
  slug: string;
  title: string;
  category: string;
  description: string;
  image: string;
  model: string;
  alt: string;
  specs: DesignSpecs;
  versions?: DesignVersion[];
};

export const designs: DesignItem[] = [
  {
    slug: "3d-scanner",
    title: "3D Scanner",
    category: "MECHANICAL ASSEMBLY",
    description: "A modular time-of-flight scanner that turns measurements of a rotating object into a 3D point cloud.",
    image: "/scanner/default-view.webp?v=6",
    model: "/scanner/model.glb.gz?v=6",
    alt: "CAD model of the redesigned modular 3D time-of-flight scanner (v2)",
    specs: { rev: "2.0", parts: 28, envelope: "250 × 132 × 262 mm" },
    versions: [
      {
        label: "v2",
        image: "/scanner/default-view.webp?v=6",
        model: "/scanner/model.glb.gz?v=6",
        alt: "CAD model of the redesigned modular 3D time-of-flight scanner (v2)",
        filename: "3d-scanner-v2.glb",
        specs: { rev: "2.0", parts: 28, envelope: "250 × 132 × 262 mm" },
      },
      {
        label: "v1",
        image: "/scanner/default-view-v1.webp?v=3",
        model: "/scanner/model-v1.glb.gz?v=3",
        alt: "CAD model of the original infrared 3D scanner (v1)",
        filename: "3d-scanner-v1.glb",
        specs: { rev: "1.0", parts: 24, envelope: "120 × 262 × 260 mm" },
      },
    ],
  },
  {
    slug: "spectrophotometer",
    title: "Portable Spectrophotometer",
    category: "OPTICAL INSTRUMENT",
    description: "A portable instrument for estimating analyte concentrations in water samples from their light absorption.",
    image: "/spectrophotometer/default-view.webp?v=6",
    model: "/spectrophotometer/model.glb.gz?v=6",
    alt: "CAD model of the portable spectrophotometer and its cuvette holder",
    specs: { rev: "1.0", parts: 9, envelope: "195 × 89 × 64 mm" },
  },
  {
    slug: "smartbin",
    title: "Auto-Sealing SmartBin",
    category: "MECHATRONIC ASSEMBLY",
    description: "A rolling motorized bin with dual ToF sensors that heat-seals full liners and vacuum-loads a fresh bag.",
    image: "/smartbin/default-view.webp?v=1",
    model: "/smartbin/model.glb.gz?v=1",
    alt: "CAD model of the auto-sealing rolling SmartBin assembly",
    specs: { rev: "1.0", parts: 18, envelope: "600 × 667 × 1138 mm" },
  },
  {
    slug: "geosafe-node",
    title: "GeoSafe Monitoring Node",
    category: "GEOHAZARD TELEMETRY STATION",
    description: "A solar-powered field station combining tiltmeter, piezometer, and soil moisture sensors for landslide and earthquake monitoring.",
    image: "/geosafe-node/default-view.webp?v=2",
    model: "/geosafe-node/model.glb.gz?v=2",
    alt: "CAD model of the solar-powered GeoSafe landslide and earthquake monitoring node",
    specs: { rev: "1.0", parts: 21, envelope: "1480 × 1409 × 2257 mm" },
  },
  {
    slug: "clamp-meter",
    title: "Handheld Clamp Meter",
    category: "ELECTRICAL INSTRUMENT",
    description: "A handheld instrument for measuring AC current non-invasively by clamping around a live conductor.",
    image: "/clamp-meter/default-view.webp?v=5",
    model: "/clamp-meter/model.glb.gz?v=5",
    alt: "CAD model of the handheld clamp meter assembly",
    specs: { rev: "2.0", parts: 17, envelope: "273 × 126 × 45 mm" },
  },
  {
    slug: "model-house",
    title: "Model House",
    category: "ARCHITECTURAL MODEL",
    description: "Designed as a test house for a planned smart home system at Georgia Villas.",
    image: "/model-house/house-preview.webp?v=10",
    model: "/model-house/model.glb.gz?v=10",
    alt: "CAD model of a Georgia Villas house",
    specs: { rev: "1.0", parts: 16, envelope: "2-story · 6 solar panels" },
  },
];
