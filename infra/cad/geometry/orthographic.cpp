#include "geometry.hpp"
#include <zlib.h>

namespace {
constexpr int side=1024,stride=side*3+1;
void word(string& s,unsigned n) {
  for(int shift:{24,16,8,0}) s.push_back(char((n>>shift)&255));
}
void chunk(string& png,const string& type,const string& value) {
  word(png,value.size());
  const auto pos=png.size();
  png+=type; png+=value;
  word(png,crc32(0,reinterpret_cast<const Bytef*>(png.data()+pos),4+value.size()));
}
void encode(const string& name,const string& axes,const string& rgb) {
  string png("\x89PNG\r\n\x1a\n",8),header;
  word(header,side);word(header,side);
  header.append("\x08\x02\0\0\0",5);
  chunk(png,"IHDR",header);
  chunk(png,"tEXt",string("axes\0",5)+axes);
  uLongf n=compressBound(rgb.size());
  string data(n,0);
  require(compress2(reinterpret_cast<Bytef*>(data.data()),&n,
    reinterpret_cast<const Bytef*>(rgb.data()),rgb.size(),6)==Z_OK);
  data.resize(n);
  chunk(png,"IDAT",data);chunk(png,"IEND","");
  require(png.size()<=4*1024*1024);
  frame(name,png);
}
struct Camera { const char* name;const char* axes;int right,up,depth; };
constexpr Camera cameras[]={
  {"front","-Y,+Z",1,3,-2},{"back","+Y,+Z",-1,3,2},
  {"left","-X,+Z",-2,3,-1},{"right","+X,+Z",2,3,1},
  {"top","+Z,+Y",1,2,3},{"bottom","-Z,-Y",1,-2,-3}
};
float axis(Vec p,int a){return a<0?-p[-a-1]:p[a-1];}
float edge(Vec a,Vec b,float x,float y){return (x-a[0])*(b[1]-a[1])-(y-a[1])*(b[0]-a[0]);}
}
void views(const Model& m) {
  Vec mid;float extent=0;
  for(int i=0;i<3;i++){
    mid[i]=(m.lo[i]+m.hi[i])/2;
    extent=std::max(extent,m.hi[i]-m.lo[i]);
  }
  require(extent>0);
  const float k=side*.88f/extent;
  for(auto cam:cameras){
    auto project=[&](Vec p){
      for(int i=0;i<3;i++) p[i]=(p[i]-mid[i])*k;
      return Vec{side/2+axis(p,cam.right),side/2-axis(p,cam.up),axis(p,cam.depth)};
    };
    std::vector<float> depth(side*side,-INFINITY);
    string rgb(side*stride,char(248));
    for(int y=0;y<side;y++)rgb[y*stride]=0;
    auto pixel=[&](int x,int y,float z,int shade){
      if(x<0 || y<0 || x>=side || y>=side || depth[y*side+x]>=z)return;
      depth[y*side+x]=z;
      const int at=y*stride+1+x*3;
      rgb[at]=char(shade);rgb[at+1]=char(shade+30);rgb[at+2]=char(shade+52);
    };
    for(size_t i=0;i<m.vertices.size();i+=3) {
      auto a=project(m.vertices[i]),b=project(m.vertices[i+1]),c=project(m.vertices[i+2]);
      auto area=edge(a,b,c[0],c[1]);
      if(std::abs(area)<1e-5) {
        for(auto p:{b,c}){
          int n=int(std::max(std::abs(a[0]-p[0]),std::abs(a[1]-p[1])))+1;
          for(int j=0;j<=n;j++){
            float t=float(j)/n;
            pixel(int(a[0]+t*(p[0]-a[0])),int(a[1]+t*(p[1]-a[1])),a[2]+t*(p[2]-a[2]),45);
          }
        }
        continue;
      }
      int xmin=int(std::min({a[0],b[0],c[0]})),xmax=int(std::max({a[0],b[0],c[0]}));
      int ymin=int(std::min({a[1],b[1],c[1]})),ymax=int(std::max({a[1],b[1],c[1]}));
      for(int y=ymin;y<=ymax;y++)for(int x=xmin;x<=xmax;x++){
        float u=edge(b,c,x+.5f,y+.5f)/area,v=edge(c,a,x+.5f,y+.5f)/area,w=1-u-v;
        if(u<0 || v<0 || w<0)continue;
        float z=u*a[2]+v*b[2]+w*c[2];
        pixel(x,y,z,int(std::clamp(110+z*.14f,45.f,182.f)));
      }
    }
    encode(cam.name,cam.axes,rgb);
  }
}
