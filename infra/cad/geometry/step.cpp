#include "geometry.hpp"
#include <functional>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRep_Tool.hxx>
#include <IGESCAFControl_Reader.hxx>
#include <Interface_Static.hxx>
#include <Poly_Triangulation.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <TDataStd_Name.hxx>
#include <TDF_Tool.hxx>
#include <TDocStd_Document.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>

static void mesh(Model& m,const TopoDS_Shape& shape) {
  // OCCT transfers into millimetres. Use a bounded chordal approximation, never truncate faces.
  BRepMesh_IncrementalMesh tessellator(shape,m.tolerance*1000,false,0.35,false);
  require(tessellator.IsDone());
  auto before=m.vertices.size();
  for(TopExp_Explorer e(shape,TopAbs_FACE);e.More();e.Next()) {
    const auto& face=TopoDS::Face(e.Current());
    TopLoc_Location placement;
    auto tri=BRep_Tool::Triangulation(face,placement);
    require(!tri.IsNull());
    for(int i=1;i<=tri->NbTriangles();i++) {
      int a,b,c;
      tri->Triangle(i).Get(a,b,c);
      if(face.Orientation()==TopAbs_REVERSED) std::swap(b,c);
      for(int n:{a,b,c}) {
        auto p=tri->Node(n).Transformed(placement.Transformation());
        m.vertex({float(p.X()*m.scale),float(p.Y()*m.scale),float(p.Z()*m.scale)});
      }
    }
  }
  require(m.vertices.size()>before);
}

void exchange(Model& m,bool iges) {
  Handle(TDocStd_Document) doc=new TDocStd_Document(TCollection_ExtendedString("BinXCAF"));
  auto load=[&](auto& reader) {
    reader.SetNameMode(true);
    require(Interface_Static::SetCVal("xstep.cascade.unit","MM"));
    require(reader.ReadFile("/tmp/source")==IFSelect_RetDone);
    require(reader.Transfer(doc));
  };
  if(iges){ IGESCAFControl_Reader reader;load(reader); }
  else { STEPCAFControl_Reader reader;reader.SetMatMode(true);load(reader); }
  auto tool=XCAFDoc_DocumentTool::ShapeTool(doc->Main());
  std::function<void(TDF_Label,TopLoc_Location,Json,int)> visit;
  visit=[&](TDF_Label label,TopLoc_Location loc,Json parent,int depth) {
    require(depth<=32);
    TDF_Label ref;
    if(tool->GetReferredShape(label,ref)) {
      loc=loc*tool->GetLocation(label);
      label=ref;
    }
    Handle(TDataStd_Name) attr;
    Json name=nullptr;
    if(label.FindAttribute(TDataStd_Name::GetID(),attr)) {
      const auto& value=attr->Get();
      if(value.Length()>0 && value.Length()<=160) {
        string utf8(value.LengthOfCString()+1,0);
        char* out=utf8.data(); value.ToUTF8CString(out);utf8.pop_back();name=utf8;
      }
    }
    TCollection_AsciiString entry;TDF_Tool::Entry(label,entry);
    TDF_LabelSequence children;
    tool->GetComponents(label,children,false);
    auto id=m.part(parent,entry.ToCString(),name,nullptr,nullptr,
      children.Length()?"assembly":iges?"geometry":"instance");
    if(children.IsEmpty()) mesh(m,tool->GetShape(label).Moved(loc));
    for(int i=1;i<=children.Length();i++) visit(children.Value(i),loc,id,depth+1);
  };
  TDF_LabelSequence roots;tool->GetFreeShapes(roots);
  for(int i=1;i<=roots.Length();i++) visit(roots.Value(i),TopLoc_Location(),nullptr,0);
}
