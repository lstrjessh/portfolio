"""Tessellate a multi-color XCAF STEP assembly into per-component binary meshes.

Preserves exact XCAF per-face/subpart sRGB colors and analytic B-Rep surface
normals (keeping sharp CAD edges crisp and fillets smooth). Outputs compact
binary buffers plus a manifest JSON for downstream Node/Meshopt GLB export.
"""
from __future__ import annotations

import argparse
import json
import time
from collections import defaultdict
from pathlib import Path

import numpy as np
from OCP.BRep import BRep_Tool
from OCP.BRepGProp import BRepGProp_Face
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.gp import gp_Pnt, gp_Vec
from OCP.Quantity import Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_AsciiString, TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_LabelSequence, TDF_Tool
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.XCAFPrs import (
    XCAFPrs,
    XCAFPrs_DocumentExplorer,
    XCAFPrs_IndexedDataMapOfShapeStyle,
)


def label_name(lb) -> str:
    attr = TDataStd_Name()
    if lb.FindAttribute(TDataStd_Name.GetID_s(), attr):
        return attr.Get().ToExtString()
    return ""


def label_entry(lb) -> str:
    s = TCollection_AsciiString()
    TDF_Tool.Entry_s(lb, s)
    return s.ToCString()


def style_to_rgb255(style):
    if style is None:
        return None
    if style.IsSetColorSurf():
        r, g, b = style.GetColorSurf().Values(Quantity_TOC_sRGB)
        return (
            int(max(0, min(255, round(r * 255)))),
            int(max(0, min(255, round(g * 255)))),
            int(max(0, min(255, round(b * 255)))),
        )
    if style.IsSetColorCurv():
        r, g, b = style.GetColorCurv().Values(Quantity_TOC_sRGB)
        return (
            int(max(0, min(255, round(r * 255)))),
            int(max(0, min(255, round(g * 255)))),
            int(max(0, min(255, round(b * 255)))),
        )
    return None


def quantize_rgb(rgb: tuple[int, int, int], step: int = 2) -> tuple[int, int, int]:
    return tuple(min(255, int(round(c / step) * step)) for c in rgb)


def is_cots_name(comp_name: str, is_assy: bool) -> bool:
    if is_assy:
        return True
    low = comp_name.lower()
    return any(
        k in low
        for k in (
            "lcd", "esp", "tsim", "lm2596", "mt3608", "ads", "bms", "bat",
            "chg", "usb", "motor", "leadscrew", "vl53", "switch", "button",
            "buzzer", "pcb", "wiring", "sensor", "coupling", "lm8uu", "rods",
        )
    )


def compute_face_normals(face, tri, tot_trsf, positions: np.ndarray, indices: np.ndarray) -> np.ndarray:
    """Compute smooth vertex normals for a single B-Rep face.

    Uses OpenCASCADE's analytic surface normal when UV nodes are available and
    consistent with triangle winding, falling back to area-weighted smooth
    normals within the face. Vertices are never shared across different B-Rep
    faces, so sharp CAD creases stay crisp.
    """
    n_nodes = positions.shape[0]
    p0 = positions[indices[:, 0]]
    p1 = positions[indices[:, 1]]
    p2 = positions[indices[:, 2]]
    tri_cross = np.cross(p1 - p0, p2 - p0)

    smooth = np.zeros((n_nodes, 3), dtype=np.float64)
    np.add.at(smooth, indices[:, 0], tri_cross)
    np.add.at(smooth, indices[:, 1], tri_cross)
    np.add.at(smooth, indices[:, 2], tri_cross)
    s_len = np.linalg.norm(smooth, axis=1, keepdims=True)
    valid_s = s_len[:, 0] > 1e-12
    smooth[valid_s] /= s_len[valid_s]
    smooth[~valid_s] = np.array([0.0, 0.0, 1.0])

    if not tri.HasUVNodes():
        return smooth.astype(np.float32)

    try:
        prop = BRepGProp_Face(face)
        pnt = gp_Pnt()
        vec = gp_Vec()
        analytic = np.zeros((n_nodes, 3), dtype=np.float64)
        good = np.zeros(n_nodes, dtype=bool)
        for ni in range(1, n_nodes + 1):
            uv = tri.UVNode(ni)
            prop.Normal(uv.X(), uv.Y(), pnt, vec)
            mag = vec.Magnitude()
            if mag > 1e-9:
                vec.Transform(tot_trsf)
                mag2 = vec.Magnitude()
                if mag2 > 1e-9:
                    analytic[ni - 1] = (vec.X() / mag2, vec.Y() / mag2, vec.Z() / mag2)
                    good[ni - 1] = True
        if np.any(good):
            dots = np.sum(analytic[good] * smooth[good], axis=1)
            if np.median(dots) < 0.0:
                analytic[good] *= -1.0
            bad = (~good) | (np.sum(analytic * smooth, axis=1) < 0.1)
            analytic[bad] = smooth[bad]
            return analytic.astype(np.float32)
    except Exception:
        pass

    return smooth.astype(np.float32)


def export_step(step_path: Path, out_dir: Path, lin_defl: float, ang_defl: float, cots_lin_defl: float, cots_ang_defl: float, group_depth: int = 1):
    t0 = time.time()
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"Reading XCAF STEP: {step_path} ...", flush=True)

    doc = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    reader = STEPCAFControl_Reader()
    reader.SetColorMode(True)
    reader.SetNameMode(True)
    reader.SetLayerMode(True)
    status = reader.ReadFile(str(step_path))
    if not reader.Transfer(doc):
        raise RuntimeError(f"Failed to transfer STEP file: {step_path} (status={status})")

    st_tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    free = TDF_LabelSequence()
    st_tool.GetFreeShapes(free)
    if free.Length() == 0:
        raise RuntimeError("No free shapes found in STEP document.")

    root_lb = free.Value(1)
    root_name = label_name(root_lb)
    print(f"Loaded '{root_name}' in {time.time() - t0:.1f}s — tessellating...", flush=True)

    meshed_refs: set[str] = set()
    style_maps: dict[str, XCAFPrs_IndexedDataMapOfShapeStyle] = {}

    # Maintain top-level component order as encountered in XCAF assembly traversal
    comp_order: list[str] = []
    comp_meta: dict[str, dict] = {}
    comp_buckets: dict[str, dict[tuple[int, int, int], dict[str, list[np.ndarray]]]] = {}
    comp_vcount: dict[str, dict[tuple[int, int, int], int]] = {}

    exp = XCAFPrs_DocumentExplorer(doc, 0)
    while exp.More():
        node = exp.Current()
        if not node.IsAssembly:
            depth = exp.CurrentDepth()
            pick_depth = min(depth, group_depth)
            top_node = exp.Current(pick_depth) if pick_depth >= 1 else node
            top_key = label_entry(top_node.Label)
            if top_key not in comp_meta:
                inst_name = label_name(top_node.Label)
                ref_name = label_name(top_node.RefLabel)
                comp_name = inst_name or ref_name or f"Part_{len(comp_order) + 1:02d}"
                comp_is_cots = is_cots_name(comp_name, st_tool.IsAssembly_s(top_node.RefLabel))
                comp_order.append(top_key)
                comp_meta[top_key] = {
                    "name": comp_name,
                    "ref": ref_name,
                    "isCots": comp_is_cots,
                }
                comp_buckets[top_key] = defaultdict(lambda: {"pos": [], "nrm": [], "idx": []})
                comp_vcount[top_key] = defaultdict(int)

            is_cots = comp_meta[top_key]["isCots"]
            ld = cots_lin_defl if is_cots else lin_defl
            ad = cots_ang_defl if is_cots else ang_defl

            ref_lb = node.RefLabel
            ref_shp = st_tool.GetShape_s(ref_lb)
            entry = label_entry(ref_lb)
            if entry not in meshed_refs:
                BRepMesh_IncrementalMesh(ref_shp, ld, False, ad, True)
                meshed_refs.add(entry)
            if entry not in style_maps:
                smap = XCAFPrs_IndexedDataMapOfShapeStyle()
                XCAFPrs.CollectStyleSettings_s(ref_lb, TopLoc_Location(), smap)
                style_maps[entry] = smap
            smap = style_maps[entry]

            node_rgb = style_to_rgb255(node.Style)
            if smap.Contains(ref_shp):
                cand = style_to_rgb255(smap.FindFromKey(ref_shp))
                if cand is not None:
                    node_rgb = cand
            if node_rgb is None:
                node_rgb = style_to_rgb255(top_node.Style) or (175, 178, 184)

            node_trsf = node.Location.Transformation()
            buckets = comp_buckets[top_key]
            vcount = comp_vcount[top_key]

            fe = TopExp_Explorer(ref_shp, TopAbs_FACE)
            while fe.More():
                face = TopoDS.Face_s(fe.Current())
                f_rgb = node_rgb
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
                    tot_trsf = node_trsf.Multiplied(floc.Transformation())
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
        exp.Next()

    bin_path = out_dir / "geometry.bin"
    manifest_components = []
    total_tris = 0
    byte_offset = 0

    with bin_path.open("wb") as bf:
        for idx, top_key in enumerate(comp_order, start=1):
            meta = comp_meta[top_key]
            buckets = comp_buckets[top_key]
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
                f"  [{idx:2d}/{len(comp_order)}] {meta['name']:34s} | {len(comp_meshes):2d} colors | {comp_tris:7d} tris",
                flush=True,
            )

    manifest = {
        "root": root_name,
        "source": str(step_path.name),
        "binary": "geometry.bin",
        "totalTriangles": total_tris,
        "components": manifest_components,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(
        f"Done in {time.time() - t0:.1f}s -> {out_dir} ({total_tris:,} tris, {byte_offset / 1024 / 1024:.1f} MB bin)",
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser(description="Extract multi-color XCAF STEP assembly into binary meshes.")
    parser.add_argument("input", type=Path, help="Input XCAF STEP file")
    parser.add_argument("output", type=Path, help="Output cache directory")
    parser.add_argument("--lin-defl", type=float, default=0.10, help="Linear deflection for printed parts (mm)")
    parser.add_argument("--ang-defl", type=float, default=0.20, help="Angular deflection for printed parts (rad)")
    parser.add_argument("--cots-lin-defl", type=float, default=0.16, help="Linear deflection for COTS assemblies (mm)")
    parser.add_argument("--cots-ang-defl", type=float, default=0.28, help="Angular deflection for COTS assemblies (rad)")
    parser.add_argument("--depth", type=int, default=1, help="Assembly depth at which components are grouped (default: 1)")
    args = parser.parse_args()
    export_step(args.input, args.output, args.lin_defl, args.ang_defl, args.cots_lin_defl, args.cots_ang_defl, args.depth)


if __name__ == "__main__":
    main()
