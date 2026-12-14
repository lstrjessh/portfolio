"""Assemble and tessellate the multi-STEP GeoSafe Landslide & Earthquake Node.

Combines all 7 source STEP files into a unified assembly frame (Z = -25 mm
ground surface datum), preserving all solar/battery/sensor wiring:
  - Aligns the 4 ground anchor drill screws to the solar stand's cross-base feet.
  - Mounts the Raspberry Pi 4 inside the open weatherproof control enclosure.
  - Routes the buried Tiltmeter's trunk cable directly into PG11 Gland #2.
  - Connects the full-length Piezometer cable and Soil Moisture Sensor cable
    end-to-end to the Tiltmeter's subsurface branch leads.
  - Splits the hinged enclosure door for live kinematics.

Outputs binary mesh buffers + manifest.json compatible with tools/lib/build-glb.mjs.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from collections import defaultdict
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import numpy as np
from OCP.Bnd import Bnd_Box
from OCP.BRep import BRep_Tool
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.gp import gp_Ax1, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.XCAFPrs import (
    XCAFPrs,
    XCAFPrs_DocumentExplorer,
    XCAFPrs_IndexedDataMapOfShapeStyle,
)

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
_spec = spec_from_file_location("export_xcaf_step", Path(__file__).resolve().parent.parent / "export-xcaf-step.py")
_mod = module_from_spec(_spec)
_spec.loader.exec_module(_mod)
compute_face_normals = _mod.compute_face_normals
label_entry = _mod.label_entry
label_name = _mod.label_name
quantize_rgb = _mod.quantize_rgb
style_to_rgb255 = _mod.style_to_rgb255

# Empty/void placeholder nodes inside Solarcell.step
SKIP_VOID_NAMES = {
    "Part3^Solar Cell 200WX2_default:1",
    "Ecots_LED_ADD_Cable Grand PG11:1",
    "Dummy_night_switch_default:1",
}


def read_step_doc(path: Path):
    doc = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    reader = STEPCAFControl_Reader()
    reader.SetColorMode(True)
    reader.SetNameMode(True)
    reader.SetLayerMode(True)
    status = reader.ReadFile(str(path))
    if not reader.Transfer(doc):
        raise RuntimeError(f"Failed to read STEP: {path} (status={status})")
    return doc, XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())


def make_translate(dx: float, dy: float, dz: float) -> gp_Trsf:
    t = gp_Trsf()
    t.SetTranslation(gp_Vec(dx, dy, dz))
    return t


def make_rotate(axis_origin, axis_dir, deg: float) -> gp_Trsf:
    t = gp_Trsf()
    t.SetRotation(gp_Ax1(gp_Pnt(*axis_origin), gp_Dir(*axis_dir)), math.radians(deg))
    return t


def tessellate_shape_into(
    shape,
    extra_trsf: gp_Trsf,
    lin_defl: float,
    ang_defl: float,
    default_rgb: tuple[int, int, int],
    smap: XCAFPrs_IndexedDataMapOfShapeStyle | None,
    buckets: dict,
    vcount: dict,
):
    BRepMesh_IncrementalMesh(shape, lin_defl, False, ang_defl, True)
    fe = TopExp_Explorer(shape, TopAbs_FACE)
    while fe.More():
        face = TopoDS.Face_s(fe.Current())
        f_rgb = default_rgb
        if smap is not None:
            if smap.Contains(face):
                cand = style_to_rgb255(smap.FindFromKey(face))
                if cand is not None:
                    f_rgb = cand
            else:
                face_fwd = TopoDS.Face_s(face.Oriented(face.Orientation()))
                if smap.Contains(face_fwd):
                    cand = style_to_rgb255(smap.FindFromKey(face_fwd))
                    if cand is not None:
                        f_rgb = cand

        floc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, floc)
        if tri is not None and tri.NbTriangles() > 0:
            tot_trsf = extra_trsf.Multiplied(floc.Transformation())
            n_nodes = tri.NbNodes()
            n_tris = tri.NbTriangles()

            pos = np.empty((n_nodes, 3), dtype=np.float32)
            for ni in range(1, n_nodes + 1):
                p = tri.Node(ni).Transformed(tot_trsf)
                pos[ni - 1, 0] = p.X()
                pos[ni - 1, 1] = p.Y()
                pos[ni - 1, 2] = p.Z()

            rev = face.Orientation() == TopAbs_REVERSED
            if tot_trsf.IsNegative():
                rev = not rev

            tris = np.empty((n_tris, 3), dtype=np.uint32)
            for ti in range(1, n_tris + 1):
                n1, n2, n3 = tri.Triangle(ti).Get()
                if rev:
                    tris[ti - 1, 0] = n1 - 1
                    tris[ti - 1, 1] = n3 - 1
                    tris[ti - 1, 2] = n2 - 1
                else:
                    tris[ti - 1, 0] = n1 - 1
                    tris[ti - 1, 1] = n2 - 1
                    tris[ti - 1, 2] = n3 - 1

            nrm = compute_face_normals(face, tri, tot_trsf, pos, tris)
            qrgb = quantize_rgb(f_rgb, step=2)
            base = vcount[qrgb]
            buckets[qrgb]["pos"].append(pos)
            buckets[qrgb]["nrm"].append(nrm)
            buckets[qrgb]["idx"].append(tris + base)
            vcount[qrgb] = base + n_nodes
        fe.Next()


def main():
    parser = argparse.ArgumentParser(description="Assemble and tessellate GeoSafe Node STEP files.")
    parser.add_argument("source_dir", type=Path, help="Folder containing the 7 GeoSafe Node STEP files")
    parser.add_argument("out_dir", type=Path, help="Output cache directory")
    args = parser.parse_args()

    t0 = time.time()
    src = args.source_dir
    out_dir = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    comp_order: list[str] = []
    comp_meta: dict[str, dict] = {}
    comp_buckets: dict[str, dict] = {}
    comp_vcount: dict[str, dict] = {}

    def ensure_comp(name: str, is_cots: bool):
        if name not in comp_meta:
            comp_order.append(name)
            comp_meta[name] = {"name": name, "ref": name, "isCots": is_cots}
            comp_buckets[name] = defaultdict(lambda: {"pos": [], "nrm": [], "idx": []})
            comp_vcount[name] = defaultdict(int)
        return comp_buckets[name], comp_vcount[name]

    # ------------------------------------------------------------------
    # 1. Solarcell.step (main station WITH battery & PV wiring; splits EE Box door)
    # ------------------------------------------------------------------
    print("Loading Solarcell.step (including battery & PV wiring) ...", flush=True)
    doc, st = read_step_doc(src / "Solarcell.step")
    style_maps: dict[str, XCAFPrs_IndexedDataMapOfShapeStyle] = {}
    exp = XCAFPrs_DocumentExplorer(doc, 0)
    while exp.More():
        n = exp.Current()
        if not n.IsAssembly:
            depth = exp.CurrentDepth()
            top = exp.Current(1) if depth >= 1 else n
            top_name = label_name(top.Label) or label_name(top.RefLabel)
            if top_name in SKIP_VOID_NAMES:
                exp.Next()
                continue

            ref_lb = n.RefLabel
            ref_shp = st.GetShape_s(ref_lb)
            entry = label_entry(ref_lb)
            if entry not in style_maps:
                smap = XCAFPrs_IndexedDataMapOfShapeStyle()
                XCAFPrs.CollectStyleSettings_s(ref_lb, TopLoc_Location(), smap)
                style_maps[entry] = smap
            smap = style_maps[entry]

            rgb = style_to_rgb255(n.Style)
            if smap.Contains(ref_shp):
                cand = style_to_rgb255(smap.FindFromKey(ref_shp))
                if cand is not None:
                    rgb = cand
            if rgb is None:
                rgb = style_to_rgb255(top.Style) or (175, 178, 184)

            trsf = n.Location.Transformation()

            if "EE_Box_KBSW9003" in top_name:
                b_body, v_body = ensure_comp("EE_Box_Body", False)
                b_door, v_door = ensure_comp("EE_Box_Door", False)
                se = TopExp_Explorer(ref_shp, TopAbs_SOLID)
                si = 0
                while se.More():
                    sol = TopoDS.Solid_s(se.Current())
                    if si >= 12:
                        tessellate_shape_into(sol, trsf, 0.9, 0.25, rgb, smap, b_door, v_door)
                    else:
                        tessellate_shape_into(sol, trsf, 0.9, 0.25, rgb, smap, b_body, v_body)
                    si += 1
                    se.Next()
                exp.Next()
                continue

            if "Solacell 220W" in top_name:
                cname, is_cots, ld, ad = "Solar_Panels_2x220W", False, 1.2, 0.28
            elif "Structure _support" in top_name:
                cname, is_cots, ld, ad = "Mounting_Frame", False, 1.0, 0.26
            elif "BATTERY 12v" in top_name:
                cname, is_cots, ld, ad = "Battery_12V_150Ah", True, 1.0, 0.28
            elif "Solar Charge Controller" in top_name:
                cname, is_cots, ld, ad = "Solar_Charge_Controller", True, 0.8, 0.30
            elif "Inverter-DUMMY500W" in top_name:
                cname, is_cots, ld, ad = "Inverter_500W", True, 0.8, 0.30
            elif "PV_Connector" in top_name:
                cname, is_cots, ld, ad = "PV_Junction_Connectors", True, 1.0, 0.32
            elif "Support control" in top_name:
                cname, is_cots, ld, ad = "Control_Box_Bracket", False, 0.9, 0.25
            elif "PG11 Gland" in top_name:
                cname, is_cots, ld, ad = "Cable_Glands_PG11", True, 0.8, 0.32
            elif "MC4_Connector" in top_name:
                cname, is_cots, ld, ad = "MC4_Connectors", True, 0.8, 0.32
            elif "Assem3" in top_name:
                cname, is_cots, ld, ad = "DIN_Breakers_Surge", True, 0.7, 0.30
            elif "Part4^" in top_name:
                cname, is_cots, ld, ad = "Battery_Power_Cables", True, 0.8, 0.30
                rgb = (196, 62, 54)
            elif "Part5^" in top_name:
                cname, is_cots, ld, ad = "Battery_Power_Cables", True, 0.8, 0.30
                rgb = (44, 52, 58)
            elif "Part10^" in top_name:
                cname, is_cots, ld, ad = "Solar_PV_Cables", True, 0.8, 0.30
                rgb = (186, 66, 56)
            elif "Part11^" in top_name:
                cname, is_cots, ld, ad = "Solar_PV_Cables", True, 0.8, 0.30
                rgb = (44, 52, 58)
            else:
                cname, is_cots, ld, ad = top_name, True, 1.0, 0.30

            buckets, vcount = ensure_comp(cname, is_cots)
            tessellate_shape_into(ref_shp, trsf, ld, ad, rgb, smap, buckets, vcount)
        exp.Next()

    # ------------------------------------------------------------------
    # 2. 25mm Threaded Drillscrews.step -> shift dY = -875.8 mm onto 4 base feet
    # ------------------------------------------------------------------
    print("Loading 25mm Threaded Drillscrews.step ...", flush=True)
    doc, st = read_step_doc(src / "25mm Threaded Drillscrews.step")
    buckets, vcount = ensure_comp("Ground_Anchor_Screws_4x", False)
    anchor_trsf = make_translate(0.0, -875.8, 0.0)
    exp = XCAFPrs_DocumentExplorer(doc, 0)
    while exp.More():
        n = exp.Current()
        if not n.IsAssembly:
            shp = st.GetShape_s(n.RefLabel)
            tot = anchor_trsf.Multiplied(n.Location.Transformation())
            tessellate_shape_into(shp, tot, 0.5, 0.24, (175, 182, 188), None, buckets, vcount)
        exp.Next()

    # ------------------------------------------------------------------
    # 3. RaspberryPI MCU.step -> mounted inside open enclosure upper backplate
    # ------------------------------------------------------------------
    print("Loading RaspberryPI MCU.step ...", flush=True)
    doc, st = read_step_doc(src / "RaspberryPI MCU.step")
    buckets, vcount = ensure_comp("RaspberryPi_4_MCU", True)
    rpi_rot = make_rotate((0.0, 0.0, 0.0), (0.0, 0.0, 1.0), 180.0)
    rpi_pos = make_translate(275.0, 565.0, 845.0)
    rpi_trsf = rpi_pos.Multiplied(rpi_rot)
    exp = XCAFPrs_DocumentExplorer(doc, 0)
    while exp.More():
        n = exp.Current()
        if not n.IsAssembly:
            ref_lb = n.RefLabel
            ref_shp = st.GetShape_s(ref_lb)
            smap = XCAFPrs_IndexedDataMapOfShapeStyle()
            XCAFPrs.CollectStyleSettings_s(ref_lb, TopLoc_Location(), smap)
            rgb = style_to_rgb255(n.Style)
            if smap.Contains(ref_shp):
                cand = style_to_rgb255(smap.FindFromKey(ref_shp))
                if cand is not None:
                    rgb = cand
            if rgb is None:
                rgb = (160, 168, 174)
            tot = rpi_trsf.Multiplied(n.Location.Transformation())
            tessellate_shape_into(ref_shp, tot, 0.35, 0.34, rgb, smap, buckets, vcount)
        exp.Next()

    # ------------------------------------------------------------------
    # 4. Tiltmeter v2.step (WITH full trunk & branch wiring!)
    #    Main trunk wire tip (198.4, 480.8, 977.6) lands dead-center inside
    #    PG11 Gland #2 (178.5, 498.5, 385.0) -> offset (-19.9, +17.7, -592.6 mm).
    #    Buries Tiltmeter cylinder underground at Z = -628..-189 mm (spikes to -748.6 mm)!
    # ------------------------------------------------------------------
    print("Loading Tiltmeter v2.step (full underground depth + wiring) ...", flush=True)
    doc, st = read_step_doc(src / "Tiltmeter v2.step")
    b_tilt, v_tilt = ensure_comp("Tiltmeter_Sensor", False)
    b_wire, v_wire = ensure_comp("Sensor_Cable_Harness", True)
    tilt_dx, tilt_dy, tilt_dz = -19.9, 17.7, -592.6
    tilt_trsf = make_translate(tilt_dx, tilt_dy, tilt_dz)
    exp = XCAFPrs_DocumentExplorer(doc, 0)
    while exp.More():
        n = exp.Current()
        if not n.IsAssembly:
            shp = st.GetShape_s(n.RefLabel)
            tot = tilt_trsf.Multiplied(n.Location.Transformation())
            se = TopExp_Explorer(shp, TopAbs_SOLID)
            si = 0
            while se.More():
                sol = TopoDS.Solid_s(se.Current())
                if si == 2:
                    tessellate_shape_into(sol, tot, 0.65, 0.28, (54, 66, 74), None, b_wire, v_wire)
                else:
                    tessellate_shape_into(sol, tot, 0.45, 0.22, (85, 145, 132), None, b_tilt, v_tilt)
                si += 1
                se.Next()
        exp.Next()

    # ------------------------------------------------------------------
    # 5. Moisture_sensor_cover.step (WITH full 147 mm vertical cable!)
    #    Connects end-to-end to Tiltmeter's Ø2.4 mm branch tip:
    #    (-199.7 + tilt_dx, -8.4 + tilt_dy, 438.0 + tilt_dz) = (-219.6, 9.3, -154.6).
    #    Native cable top is at (207.5, 7.8, 409.8) -> buries housing at Z = -347.6..-299.5 mm.
    # ------------------------------------------------------------------
    print("Loading Moisture_sensor_cover.step (underground + cable) ...", flush=True)
    doc, st = read_step_doc(src / "Moisture_sensor_cover.step")
    buckets, vcount = ensure_comp("Moisture_Sensor_Housing", False)
    cov_dx = -219.6 - 207.5
    cov_dy = 9.3 - 7.8
    cov_dz = -154.6 - 409.8
    cov_trsf = make_translate(cov_dx, cov_dy, cov_dz)
    exp = XCAFPrs_DocumentExplorer(doc, 0)
    while exp.More():
        n = exp.Current()
        if not n.IsAssembly:
            shp = st.GetShape_s(n.RefLabel).Located(n.Location)
            se = TopExp_Explorer(shp, TopAbs_SOLID)
            if se.More():
                sol0 = TopoDS.Solid_s(se.Current())
                tessellate_shape_into(sol0, cov_trsf, 0.35, 0.24, (190, 200, 204), None, buckets, vcount)
        exp.Next()

    # ------------------------------------------------------------------
    # 6. Moisture_sensor v1.step -> mate blade cleanly inside buried housing
    #    Housing center after cov_trsf: X = -219.6, Y = -3.8 + 1.5 = -2.3, Z_bot = -347.6.
    #    Blade top seated at Z = -324.6 -> bottom extends to Z = -422.6 mm underground.
    # ------------------------------------------------------------------
    print("Loading Moisture_sensor v1.step (underground) ...", flush=True)
    doc, st = read_step_doc(src / "Moisture_sensor v1.step")
    buckets, vcount = ensure_comp("Soil_Moisture_Probe", False)
    ms_trsf = make_translate(-219.6 - 161.8, -2.3 - (-1.3), -324.6 - (-160.3))
    exp = XCAFPrs_DocumentExplorer(doc, 0)
    while exp.More():
        n = exp.Current()
        if not n.IsAssembly:
            shp = st.GetShape_s(n.RefLabel).Located(n.Location)
            se = TopExp_Explorer(shp, TopAbs_SOLID)
            while se.More():
                sol = TopoDS.Solid_s(se.Current())
                bb = Bnd_Box()
                BRepBndLib.Add_s(sol, bb)
                if not bb.IsVoid():
                    x0, y0, z0, x1, y1, z1 = bb.Get()
                    if (z1 - z0) > 40.0:
                        tessellate_shape_into(sol, ms_trsf, 0.30, 0.22, (55, 118, 96), None, buckets, vcount)
                se.Next()
        exp.Next()

    # ------------------------------------------------------------------
    # 7. Piezometer.step (WITH full 475 mm borehole cable!)
    #    Rotate +90 deg around X about (-398.0, -622.0, -895.6) so cable top (-398, -94.7, -895.6)
    #    moves to (-398.0, -622.0, -368.3), then translate end-to-end onto Tiltmeter's
    #    Ø6.8 mm branch tip (-312.8 + tilt_dx, 4.9 + tilt_dy, 440.0 + tilt_dz) = (-332.7, 22.6, -152.6).
    #    Hangs stainless OMEGA PX409 transducer deep underground at Z = -730.9..-628.1 mm!
    # ------------------------------------------------------------------
    print("Loading Piezometer.step (deep borehole + full cable) ...", flush=True)
    doc, st = read_step_doc(src / "Piezometer.step")
    buckets, vcount = ensure_comp("Borehole_Piezometer", False)
    pz_rot = make_rotate((-398.0, -622.0, -895.6), (1.0, 0.0, 0.0), 90.0)
    pz_shift = make_translate(-332.7 - (-398.0), 22.6 - (-622.0), -152.6 - (-368.3))
    pz_trsf = pz_shift.Multiplied(pz_rot)
    exp = XCAFPrs_DocumentExplorer(doc, 0)
    while exp.More():
        n = exp.Current()
        if not n.IsAssembly:
            shp = st.GetShape_s(n.RefLabel).Located(n.Location)
            tessellate_shape_into(shp, pz_trsf, 0.35, 0.24, (196, 206, 212), None, buckets, vcount)
        exp.Next()

    # ------------------------------------------------------------------
    # Write binary buffers + manifest.json
    # ------------------------------------------------------------------
    bin_path = out_dir / "geometry.bin"
    manifest_components = []
    total_tris = 0
    byte_offset = 0

    with bin_path.open("wb") as bf:
        for idx, cname in enumerate(comp_order, start=1):
            meta = comp_meta[cname]
            buckets = comp_buckets[cname]
            comp_meshes = []
            comp_tris = 0
            for qrgb, data in buckets.items():
                pos_arr = np.ascontiguousarray(np.concatenate(data["pos"], axis=0), dtype="<f4")
                nrm_arr = np.ascontiguousarray(np.concatenate(data["nrm"], axis=0), dtype="<f4")
                idx_arr = np.ascontiguousarray(np.concatenate(data["idx"], axis=0), dtype="<u4")

                pos_bytes = pos_arr.tobytes()
                nrm_bytes = nrm_arr.tobytes()
                idx_bytes = idx_arr.tobytes()

                pos_off = byte_offset
                bf.write(pos_bytes)
                byte_offset += len(pos_bytes)

                nrm_off = byte_offset
                bf.write(nrm_bytes)
                byte_offset += len(nrm_bytes)

                idx_off = byte_offset
                bf.write(idx_bytes)
                byte_offset += len(idx_bytes)

                nt = int(idx_arr.shape[0])
                comp_tris += nt
                comp_meshes.append(
                    {
                        "rgb": list(qrgb),
                        "vertices": int(pos_arr.shape[0]),
                        "triangles": nt,
                        "posOffset": pos_off,
                        "posLength": len(pos_bytes),
                        "nrmOffset": nrm_off,
                        "nrmLength": len(nrm_bytes),
                        "idxOffset": idx_off,
                        "idxLength": len(idx_bytes),
                    }
                )

            total_tris += comp_tris
            manifest_components.append(
                {
                    "name": meta["name"],
                    "ref": meta["ref"],
                    "isCots": meta["isCots"],
                    "triangles": comp_tris,
                    "meshes": comp_meshes,
                }
            )
            print(
                f"  [{idx:2d}/{len(comp_order)}] {meta['name']:28s} | {len(comp_meshes):2d} colors | {comp_tris:7d} tris",
                flush=True,
            )

    manifest = {
        "root": "GeoSafe_Node_v1",
        "source": "Geosafe Node - Landslide and Earthquake (7 STEP files)",
        "binary": "geometry.bin",
        "totalTriangles": total_tris,
        "components": manifest_components,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(
        f"Done in {time.time() - t0:.1f}s -> {out_dir} ({total_tris:,} tris, {byte_offset / 1024 / 1024:.1f} MB bin)",
        flush=True,
    )


if __name__ == "__main__":
    main()
