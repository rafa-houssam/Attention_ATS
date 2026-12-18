"""Optional refresh of the public-domain Natural Earth context map."""
import json
from pathlib import Path
from urllib.request import urlretrieve
from zipfile import ZipFile

import shapefile
from shapely.geometry import shape, box

CACHE = Path(".scratch")
CACHE.mkdir(exist_ok=True)
REGION = box(-34, -3, 40, 58)


def records(theme):
    path = CACHE / (theme + ".zip")
    if not path.exists():
        urlretrieve(f"https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_{theme}.zip", path)
    with shapefile.Reader(str(path)) as src:
        for record in src.iterShapeRecords(bbox=REGION.bounds):
            if not record.shape.shapeType:
                continue
            geom = shape(record.shape.__geo_interface__)
            if REGION.intersects(geom):
                yield record.record, REGION.intersection(geom)


def parts(geom):
    if geom.geom_type.startswith("Multi") or geom.geom_type == "GeometryCollection":
        for sub in geom.geoms:
            yield from parts(sub)
    elif geom.geom_type in ["LineString", "Polygon"]:
        pts = geom.exterior.coords if geom.geom_type == "Polygon" else geom.coords
        yield [[round(x, 4), round(y, 4)] for x, y in pts]


def geometry(theme, tolerance):
    return [line for _, geom in records(theme) for line in parts(geom.simplify(tolerance))]


def build():
    cities = []
    for rec, pt in records("populated_places_simple"):
        if rec.adm0_a3 != "DZA":
            cities.append([rec.name, round(pt.x, 5), round(pt.y, 5), rec.pop_max, rec.adm0_a3])
    gazetteer = CACHE / "DZ.zip"
    if not gazetteer.exists():
        urlretrieve("https://download.geonames.org/export/dump/DZ.zip", gazetteer)
    with ZipFile(gazetteer) as archive:
        for line in archive.read("DZ.txt").decode().splitlines():
            row = line.split("\t")
            if row[6] == "P" and (int(row[14]) >= 500 or row[7].startswith("PPLA")):
                cities.append([row[1], float(row[5]), float(row[4]), int(row[14]), "DZA"])
    cities.sort(key=lambda row: -row[3])
    features = {
        "land": geometry("admin_0_countries", .003),
        "region": geometry("admin_1_states_provinces_lines", .008),
        "roads": geometry("roads", .006),
        "cities": cities,
    }
    print({key: len(arr) for key, arr in features.items()})
    Path("public/atlas.json").write_text(json.dumps(features, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    build()
