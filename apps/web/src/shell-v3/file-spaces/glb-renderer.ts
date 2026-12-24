import type { Camera } from "../../components/rich-preview/model/interaction";
import { direction, plane, projection } from "../../components/rich-preview/model/interaction";
import type { GlbModel, Vec3 } from "./glb-parser";
import { FLOATS_PER_VERTEX } from "./glb-parser";

export { initialCamera } from "../../components/rich-preview/model/interaction";
export type { Camera };

// Orthographic camera. The first triangle covers the viewport for a procedural
// ground grid. The second pass draws all geometry from one interleaved buffer.
const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 color;
layout(location=3) in vec3 emission;
uniform bool ground;
layout(location=4) in vec3 travel;
uniform float explosion;
out vec3 relative;
uniform mat3 basis;
uniform vec3 scale;
out vec3 n, albedo, glow, bary;
out vec2 screen;
void main(){
  n=normal;
  albedo=color;
  glow=emission;
  bary=vec3(gl_VertexID%3==0,gl_VertexID%3==1,gl_VertexID%3==2);
  screen=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  relative=position+travel*explosion;
  vec3 view=relative*basis;
  gl_Position=ground?vec4(screen,0.,1.):vec4(view*scale,1.);
}`;
const fragment = `#version 300 es
precision highp float;
in vec3 n, albedo, glow, bary;
in vec2 screen;
in vec3 relative;
uniform vec4 section;
uniform mat3 basis;
uniform vec3 scale,ink;
uniform float floorY,stepSize;
uniform bool wire,ground;
out vec4 pixel;
float light(vec3 N,vec3 L){
  return max(dot(N,normalize(L)),0.);
}
void main(){
  if(ground){
    // Intersect a parallel view ray with the horizontal plane.
    vec3 pos=basis*vec3(screen/scale.xy,0.);
    pos+=basis[2]*((floorY-pos.y)/max(0.001,basis[2].y));
    vec2 uv=pos.xz/stepSize;
    vec2 d=abs(fract(uv+0.5)-0.5)/max(fwidth(uv),vec2(0.0001));
    float line=1.-smoothstep(0.,1.15,min(d.x,d.y));
    float fade=1.-smoothstep(0.32,1.48,length(screen));
    float alpha=0.15*line*fade*smoothstep(0.,0.15,basis[2].y);
    pixel=vec4(ink*alpha,alpha);
    return;
  }
  if(dot(relative,section.xyz)>section.w) discard;
  vec3 N=normalize(n);
  vec3 V=basis[2];
  vec3 key=normalize(vec3(-0.55,1.,0.72));
  float diffuse=0.32+0.72*light(N,key)
    +0.34*light(N,vec3(1.,0.42,0.16))
    +0.24*light(N,vec3(0.38,0.5,-1.));
  float spec=0.075*pow(max(dot(N,normalize(key+V)),0.),30.);
  vec3 rgb=albedo*diffuse+spec+glow;
  rgb=pow(clamp(rgb,0.,1.),vec3(1./2.2));
  if(wire){
    vec3 edge=smoothstep(vec3(0.),fwidth(bary)*1.25,bary);
    float fill=min(edge.x,min(edge.y,edge.z));
    rgb=mix(ink,mix(rgb,ink,0.12),fill);
  }
  pixel=vec4(rgb,1.);
}`;

// Resolve the browser's actual foreground token, including oklch and color-mix.
function foreground(canvas: HTMLCanvasElement): Vec3 {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) throw Error("无法读取主题");
  ctx.fillStyle = getComputedStyle(canvas).color;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}

export function createGlbRenderer(canvas: HTMLCanvasElement, model: GlbModel) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!gl) return null;
  const program = gl.createProgram(),
    buffer = gl.createBuffer();
  function dispose() {
    gl?.deleteBuffer(buffer);
    gl?.deleteProgram(program);
  }
  try {
    if (!program || !buffer) throw Error("无法创建显存资源");
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw Error("无法创建着色器");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error("无法初始化着色器");
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL2RenderingContext.useProgram is a graphics API.
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    // Rebase in double precision in bounded batches. At the triangle cap,
    // avoid another full interleaved copy plus a separate travel array.
    const count = model.triangles * 3;
    const batch = Math.min(count, 32768);
    const data = new Float32Array(batch * FLOATS_PER_VERTEX);
    const vectors = new Float32Array(batch * 3);
    gl.bufferData(gl.ARRAY_BUFFER, model.vertices.byteLength + count * 12, gl.STATIC_DRAW);
    let current = 0;
    let part = model.parts[current];
    if (!part) throw Error("模型没有可显示的部件");
    let delta = direction(model, part);
    for (let start = 0; start < count; start += batch) {
      const n = Math.min(batch, count - start);
      const offset = start * FLOATS_PER_VERTEX;
      data.set(model.vertices.subarray(offset, offset + n * FLOATS_PER_VERTEX));
      for (let i = 0; i < n; i++) {
        if (i + start >= part.first + part.count) {
          part = model.parts[++current];
          if (!part) throw Error("模型部件索引无效");
          delta = direction(model, part);
        }
        for (const axis of [0, 1, 2] as const) {
          data[i * FLOATS_PER_VERTEX + axis] =
            (model.positions[(start + i) * 3 + axis] as number) - model.center[axis];
          vectors[i * 3 + axis] = delta[axis];
        }
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, offset * 4, data, 0, n * FLOATS_PER_VERTEX);
      gl.bufferSubData(gl.ARRAY_BUFFER, model.vertices.byteLength + start * 12, vectors, 0, n * 3);
    }
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, FLOATS_PER_VERTEX * 4, i * 12);
    }
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 3, gl.FLOAT, false, 0, model.vertices.byteLength);
    const location = (name: string) => gl.getUniformLocation(program, name);
    const scale = location("scale"),
      basis = location("basis"),
      wire = location("wire"),
      ground = location("ground");
    const { size } = model;
    const span = Math.hypot(...size);
    const section = location("section"),
      explosion = location("explosion");
    gl.uniform1f(location("floorY"), -size[1] / 2);
    gl.uniform1f(location("stepSize"), 10 ** Math.round(Math.log10(span / 20)));
    const ink = location("ink");
    const theme = () => gl.uniform3fv(ink, foreground(canvas));
    theme();
    if (gl.getError() !== gl.NO_ERROR) throw Error("显存不足");
    function draw(camera: Camera) {
      if (!gl || gl.isContextLost()) return;
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        2,
        3072 / Math.max(1, canvas.clientWidth, canvas.clientHeight),
      );
      const w = Math.max(1, Math.round(canvas.clientWidth * ratio)),
        h = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const { right, up, eye, fit, depth } = projection(model, camera, w, h);
      gl.uniform4fv(section, plane(model, camera));
      gl.uniform1f(explosion, camera.explode);
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform3f(scale, fit / w, fit / h, depth);
      gl.uniformMatrix3fv(basis, false, [...right, ...up, ...eye]);
      gl.uniform1i(wire, camera.wire ? 1 : 0);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1i(ground, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.uniform1i(ground, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3 * model.triangles);
    }
    return { draw, theme, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
