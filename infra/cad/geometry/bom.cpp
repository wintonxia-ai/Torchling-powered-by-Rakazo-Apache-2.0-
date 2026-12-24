#include "geometry.hpp"
string Model::part(Json parent,Json source,Json name,Json category,Json material,string basis) {
  require(rows.size()<10000);
  auto id="p"+std::to_string(rows.size()+1);
  const bool geometry=basis=="geometry";
  rows.push_back({{"schemaVersion",1},{"partId",id},{"instanceId",id},{"parentId",parent},
    {"sourceId",source},{"name",name},{"category",category},{"material",material},
    {"quantity",geometry?Json(nullptr):Json(1)},{"basis",basis},
    {"warnings",geometry?Json::array({"geometry_only"}):Json::array()}});
  return id;
}
void bom(const Model& m,const string& revision) {
  require(!m.rows.empty());
  auto data=Json({{"schemaVersion",1},{"sourceRevisionId",revision},{"unit","m"},{"rows",m.rows}}).dump();
  require(data.size()<=2*1024*1024);
  frame("bom",data);
}
