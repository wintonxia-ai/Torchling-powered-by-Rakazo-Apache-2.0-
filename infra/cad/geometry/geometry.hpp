#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <fstream>
#include <stdexcept>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>
using Json = nlohmann::json;
using Vec = std::array<float,3>;
using std::string;
inline void require(bool ok) { if (!ok) throw std::runtime_error("conversion failed"); }

struct Model {
  std::vector<Vec> vertices;
  Vec lo{1e10f,1e10f,1e10f}, hi{-1e10f,-1e10f,-1e10f};
  Json rows = Json::array();
  double scale = .001, tolerance = .0005;
  void vertex(const Vec& v) {
    require(vertices.size()<1200000);
    for (int i=0;i<3;i++) {
      require(std::isfinite(v[i]) && std::abs(v[i])<=1e9);
      lo[i]=std::min(lo[i],v[i]); hi[i]=std::max(hi[i],v[i]);
    }
    vertices.push_back(v);
  }
  string part(Json parent,Json source,Json name,Json category,Json material,string basis);
};
void frame(const string&,const string&);
void exchange(Model&,bool);
void ifc(Model&);
void views(const Model&);
void bom(const Model&,const string&);
