#include <Python.h>
#include "geometry.hpp"

// This interpreter is isolated and imports only the preinstalled read-only IFC runtime.
// No file content becomes Python code, a module name, a command or a path.
static constexpr auto extract=R"PY(
import ifcopenshell, ifcopenshell.geom, ifcopenshell.util.unit, json, struct
model=ifcopenshell.open("/tmp/source", format=".ifc")
if model.schema_identifier not in ("IFC2X3","IFC4","IFC4X3_ADD2"):
    raise ValueError()
if model.by_type("IfcExternalReference"):
    raise ValueError()
settings=ifcopenshell.geom.settings()
settings.set("use-world-coords",True)
settings.set("convert-back-units",False)
seen=set()
rows=[]
count=0
scale=ifcopenshell.util.unit.calculate_unit_scale(model)
with open("/tmp/vertices","xb") as output:
    for element in model.by_type("IfcElement"):
        guid=element.GlobalId
        if not guid or guid in seen or len(rows)>=10000:
            raise ValueError()
        seen.add(guid)
        if element.is_a("IfcOpeningElement") or not element.Representation:
            continue
        material=None
        for assoc in element.HasAssociations:
            if assoc.is_a("IfcRelAssociatesMaterial") and assoc.RelatingMaterial.is_a("IfcMaterial"):
                material=assoc.RelatingMaterial.Name or None
                break
        rows.append([guid,element.Name or None,element.is_a(),material])
        shape=ifcopenshell.geom.create_shape(settings,element,geometry_library="opencascade")
        data=shape.geometry
        vertices,faces=data.verts,data.faces
        count+=len(faces)
        if not faces or count>1200000 or len(faces)%3:
            raise ValueError()
        for idx in faces:
            if idx<0 or idx*3+2>=len(vertices):
                raise ValueError()
            output.write(struct.pack("<fff",*vertices[idx*3:idx*3+3]))
with open("/tmp/instances","x",encoding="utf8") as output:
    json.dump([scale,rows],output)
)PY";

void ifc(Model& m) {
  PyConfig config;
  PyConfig_InitIsolatedConfig(&config);
  config.write_bytecode=0;
  auto status=Py_InitializeFromConfig(&config);
  PyConfig_Clear(&config);
  require(!PyStatus_Exception(status));
  int result=PyRun_SimpleString(extract);
  require(Py_FinalizeEx()==0 && result==0);
  std::ifstream in("/tmp/instances");
  auto doc=Json::parse(in);
  m.scale=doc.at(0).get<double>();
  m.tolerance=.001;
  require(m.scale>0 && std::isfinite(m.scale));
  for(auto& row:doc.at(1)) m.part(nullptr,row.at(0),row.at(1),row.at(2),row.at(3),"instance");
  std::ifstream vertices("/tmp/vertices",std::ios::binary);
  Vec v;
  while(vertices.read(reinterpret_cast<char*>(v.data()),sizeof v)) m.vertex(v);
  require(vertices.eof() && vertices.gcount()==0);
}
