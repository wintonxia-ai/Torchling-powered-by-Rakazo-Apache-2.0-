#include "geometry.hpp"
#include <bit>
#include <cstdio>
#include <iostream>
#include <regex>
#include <unistd.h>
#include <openssl/sha.h>

static FILE* wire;
static size_t total;
void frame(const string& name,const string& data) {
  total+=data.size();
  require(!data.empty() && total<=64*1024*1024);
  unsigned char digest[SHA256_DIGEST_LENGTH];
  SHA256(reinterpret_cast<const unsigned char*>(data.data()),data.size(),digest);
  std::fprintf(wire,"CAD1 %s %zu ",name.c_str(),data.size());
  for (auto b:digest) std::fprintf(wire,"%02x",b);
  std::fputc('\n',wire);
  require(std::fwrite(data.data(),1,data.size(),wire)==data.size());
}

static void glb(const Model& m) {
  static_assert(std::endian::native==std::endian::little && sizeof(Vec)==12);
  unsigned bytes=m.vertices.size()*12;
  Json doc=Json::parse(R"({"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],
    "nodes":[{"mesh":0}],"meshes":[{"primitives":[{"attributes":{"POSITION":0},"mode":4}]}],
    "accessors":[{"bufferView":0,"componentType":5126,"type":"VEC3"}]})");
  doc["asset"]["extras"]={{"up","Z"},{"unit","m"},{"sourceToMetres",m.scale},{"tolerance",m.tolerance},{"ratio",1}};
  doc["accessors"][0].update({{"min",m.lo},{"max",m.hi},{"count",m.vertices.size()}});
  doc["buffers"]=Json::array({{{"byteLength",bytes}}});
  doc["bufferViews"]=Json::array({{{"buffer",0},{"byteLength",bytes}}});
  auto text=doc.dump();
  while (text.size()%4) text.push_back(' ');
  string out="glTF";
  auto word=[&](uint32_t x){ out.append(reinterpret_cast<char*>(&x),4); };
  word(2); word(28+text.size()+bytes); word(text.size()); out+="JSON"; out+=text;
  word(bytes); word(0x004e4942);
  out.append(reinterpret_cast<const char*>(m.vertices.data()),bytes);
  require(out.size()<=32*1024*1024);
  frame("glb",out);
}

int main(int argc,char** argv) try {
  require(argc==3);
  string format=argv[1], revision=argv[2];
  require(format=="ifc" || format=="step" || format=="iges");
  require(std::regex_match(revision,std::regex("[a-fA-F0-9-]{36}")));
  // Keep library progress messages on the bounded diagnostic channel.
  wire=fdopen(dup(STDOUT_FILENO),"wb");
  require(wire && dup2(STDERR_FILENO,STDOUT_FILENO)>=0);
  std::ofstream file("/tmp/source",std::ios::binary);
  char block[65536]; size_t size=0;
  while (std::cin.read(block,sizeof block) || std::cin.gcount()) {
    size+=std::cin.gcount(); require(size<=200*1024*1024);
    file.write(block,std::cin.gcount());
  }
  file.close(); require(size && file.good());
  Model m;
  if(format=="ifc") ifc(m);
  else exchange(m,format=="iges");
  require(m.vertices.size()>=3 && m.vertices.size()%3==0 && m.lo!=m.hi);
  glb(m); bom(m,revision); views(m);
  require(std::fclose(wire)==0);
  return 0;
} catch(...) { return 65; }
