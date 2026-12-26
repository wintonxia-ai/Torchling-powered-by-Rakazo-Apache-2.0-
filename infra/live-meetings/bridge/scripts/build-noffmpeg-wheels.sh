#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Linux x86_64. Run from the repository root with a fresh RUNNER_TEMP.
set -euo pipefail

platform=manylinux_2_28_x86_64
sdk=python-sdks/livekit-rtc
rust=$sdk/rust-sdks
output=verified/wheelhouse
report=verified/BUILD_SBOM.txt
forbidden='ffmpeg|libavcodec|libavformat|libavutil|libswscale|libswresample|avcodec_|x264|x265|openh264|libgfortran|libquadmath'

# Apply only to the disposable upstream sources. Fail on unexpected source drift.
configure_sources() {
  python3 - "$rust" "$webrtc_rev" <<'PY'
from pathlib import Path
import sys

rust = Path(sys.argv[1])
rtc = rust / "webrtc-sys/libwebrtc"

def replace(path, old, new):
    data = path.read_text()
    if data.count(old) != 1:
        raise SystemExit(f"unexpected source in {path}: {old[:60]}")
    path.write_text(data.replace(old, new))

def section(path, start, end, new):
    data = path.read_text()
    i = data.index(start)
    replace(path, data[i:data.index(end, i)], new)

client = rtc / ".gclient"
replace(client, "@m150_release", "@" + sys.argv[2])
replace(client, '"custom_deps": {},', '''"custom_deps": {
        "src/third_party/ffmpeg": None,
        "src/third_party/openh264/src": None,
    },
    "custom_vars": {"checkout_instrumented_libraries": False},''')
with client.open("a") as f:
    f.write('\ntarget_os = ["linux"]\n')

linux = rtc / "build_linux.sh"
replace(linux, r'ffmpeg_branding=\"Chrome\"', 'proprietary_codecs=false')
replace(linux, 'rtc_use_h264=true', 'rtc_use_h264=false')
replace(linux, 'rtc_use_h265=true', 'rtc_use_h265=false')
# The stock recipe prefixes FFmpeg symbols in its archive. Never run this step.
section(linux, "# prefix the bundled ffmpeg", "# The archive is the whole", "")
replace(linux, 'ninja -C "$OUTPUT_DIR" :default', '''
(
  cd src
  gn desc "$OUTPUT_DIR" //:default deps --all > "$ARTIFACTS_DIR/deps.txt"
  test -s "$ARTIFACTS_DIR/deps.txt"
  if grep -Ei 'ffmpeg|openh264|x264|x265' "$ARTIFACTS_DIR/deps.txt"; then
    echo "Forbidden target in WebRTC dependency graph" >&2
    exit 1
  fi
)
ninja -C "$OUTPUT_DIR" -j 4 :default''')
# Without WEBRTC_USE_H264 even the disabled probe embeds a codec diagnostic.
decoder = rust / "webrtc-sys/src/video_decoder_factory.cpp"
section(decoder, "// H264Decoder::IsSupported() only", "}  // namespace", """
#ifdef WEBRTC_USE_H264
#error Unexpected H264 build
#endif
bool IsInternalH264DecoderAvailable() { return false; }
""")

# room-apis normally statically links LGPL libsoxr. Preserve the WebRTC stream
# resampler and reject the separate SoX API using the existing protocol errors.
ffi = rust / "livekit-ffi"
replace(ffi / "Cargo.toml", '  "dep:soxr-sys",\n', '')
api = ffi / "src/room_apis"
for module in ("conversion", "server"):
    replace(api / module / "mod.rs", "pub mod resampler;\n", "")
replace(api / "server/mod.rs", "impl FfiHandle for Arc<Mutex<resampler::SoxResampler>> {}\n", "")
requests = api / "server/requests.rs"
replace(requests, "platform_audio, resampler,", "platform_audio,")
section(requests, "fn on_new_sox_resampler(", "fn on_new_apm(", "")
section(requests, "Request::NewSoxResampler(req)", "Request::NewApm(req)", """Request::NewSoxResampler(_) => proto::NewSoxResamplerResponse {
            message: Some(proto::new_sox_resampler_response::Message::Error(
                "SoX resampling disabled in bridge build".into())),
        }.into(),
        Request::PushSoxResampler(_) => proto::PushSoxResamplerResponse {
            error: Some("SoX resampling disabled in bridge build".into()), ..Default::default()
        }.into(),
        Request::FlushSoxResampler(_) => proto::FlushSoxResamplerResponse {
            error: Some("SoX resampling disabled in bridge build".into()), ..Default::default()
        }.into(),
        """)
PY
}

build_webrtc() (
  cd "$rust/webrtc-sys/libwebrtc"
  git init -q depot_tools
  git -C depot_tools fetch -q --depth=1 https://chromium.googlesource.com/chromium/tools/depot_tools.git "$depot_rev"
  git -C depot_tools checkout -q --detach FETCH_HEAD
  test "$(git -C depot_tools rev-parse HEAD)" = "$depot_rev"
  export DEPOT_TOOLS_UPDATE=0
  export PATH="$PWD/depot_tools:$PATH"
  # With auto-update disabled, gclient uses vpython3 but skips the Python bootstrap required by gn.
  "$PWD/depot_tools/ensure_bootstrap"
  test -s depot_tools/python3_bin_reldir.txt
  depot_tools/python-bin/python3 --version
  gclient sync -D --no-history
  test "$(git -C src rev-parse HEAD)" = "$webrtc_rev"
  test ! -e src/third_party/ffmpeg/libavcodec
  test ! -e src/third_party/openh264/src/codec
  bash build_linux.sh --arch x64 --profile release
  local bundle=linux-x64-release
  for file in lib/libwebrtc.a include/third_party/libc++/src/include/span \
              args.gn webrtc.ninja desktop_capture.ninja LICENSE.md; do
    test -s "$bundle/$file"
  done
  for arg in rtc_use_h264 rtc_use_h265 proprietary_codecs; do
    grep -Ex "[[:space:]]*${arg}[[:space:]]*=[[:space:]]*false[[:space:]]*" "$bundle/args.gn"
  done
  src/third_party/llvm-build/Release+Asserts/bin/llvm-nm --extern-only \
    "$bundle/lib/libwebrtc.a" > native-symbols.txt
  test -s native-symbols.txt
  if grep -Ei "$forbidden|[[:space:]](av_|avformat_|avpriv_|sws_|swr_)" native-symbols.txt; then
    echo 'Forbidden native symbol in libwebrtc.a' >&2
    exit 1
  fi
  {
    echo "WebRTC graph and static archive audit PASS"
    sha256sum "$bundle/deps.txt" "$bundle/lib/libwebrtc.a" "$bundle/LICENSE.md"
    echo "GN arguments"
    cat "$bundle/args.gn"
  } >> "$sbom"
  # The SDK archive and matching headers are self-contained. Reclaim only
  # these newly fetched, disposable build trees before pulling manylinux.
  rm -rf -- src depot_tools
)

# This stage runs inside PyPA's glibc 2.28 image, including the final FFI link.
build_wheels() {
  test "$(getconf GNU_LIBC_VERSION)" = "glibc 2.28"
  dnf -y --enablerepo=powertools install jq clang clang-devel lld \
    glib2-devel libX11-devel libXext-devel libXfixes-devel libXdamage-devel \
    libXrandr-devel libXcomposite-devel libdrm-devel mesa-libgbm-devel openssl-devel
  # webrtc-sys can enable hardware H.264/H.265 independently of the GN flags.
  if pkg-config --exists libva || [[ -e ${CUDA_HOME:-/usr/local/cuda}/include/cuda.h ]]; then
    echo "Unexpected VA-API or CUDA headers in the wheel builder" >&2
    exit 1
  fi
  local prefix
  manylinux-interpreters ensure cp312-cp312
  prefix=$(manylinux-interpreters list --installed --format=json |
    jq -er '.[] | select(.identifier == "cp312-cp312") | .install_path')
  export PATH="$prefix/bin:$PATH"
  python -c 'import sys; assert sys.version_info[:2] == (3, 12)'
  curl --retry 3 -fsSL https://static.rust-lang.org/rustup/archive/1.29.4/x86_64-unknown-linux-gnu/rustup-init -o rustup-init
  echo 'dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13  rustup-init' | sha256sum -c -
  chmod +x rustup-init
  ./rustup-init -y --profile minimal --default-toolchain 1.97.1 --no-modify-path
  curl --retry 3 -fsSL https://github.com/protocolbuffers/protobuf/releases/download/v25.2/protoc-25.2-linux-x86_64.zip -o protoc.zip
  echo '78ab9c3288919bdaa6cfcec6127a04813cf8a0ce406afa625e48e816abee2878  protoc.zip' | sha256sum -c -
  unzip -q protoc.zip -d protoc
  export PATH="$HOME/.cargo/bin:$PWD/protoc/bin:$PATH"
  export PROTOC_INCLUDE="$PWD/protoc/include"
  export LK_CUSTOM_WEBRTC="$PWD/$rust/webrtc-sys/libwebrtc/linux-x64-release"
  export CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=8
  test -s "$LK_CUSTOM_WEBRTC/lib/libwebrtc.a"
  {
    python -V
    rustc -V
    clang++ --version
    protoc --version
    auditwheel --version
    echo "LiveKit FFI 0.18.0, webrtc-sys 0.4.0, local static WebRTC, H264 probe and SoX API disabled"
    echo "Cargo release flags: LTO=false, codegen-units=8"
  } >> "$report"
  (
    cd "$rust"
    export CC=clang CXX=clang++
    local target=x86_64-unknown-linux-gnu
    local flags=(--locked --target "$target" -p livekit-ffi --no-default-features --features "room-apis,rustls-tls-native-roots")
    cargo tree "${flags[@]}" --edges normal,build --format '{p} {l}' > deps.txt
    if grep -E 'soxr-sys|ffmpeg-sys|openh264-sys' deps.txt; then exit 1; fi
    cargo rustc "${flags[@]}" --release --lib --crate-type cdylib
    local resources=../livekit/rtc/resources
    install -m 755 "target/$target/release/liblivekit_ffi.so" "$resources/"
    cat LICENSE livekit-ffi/WEBRTC_LICENSE.md > "$resources/LICENSE.md"
  )
  cat "$rust/deps.txt" >> "$report"
  sha256sum "$rust/Cargo.lock" "$sdk/livekit/rtc/resources/liblivekit_ffi.so" >> "$report"

  mkdir raw
  python -m pip wheel --no-cache-dir --no-deps -w raw "$sdk"
  local sdist=numpy-2.3.5.tar.gz
  curl --retry 3 -fsSL "https://files.pythonhosted.org/packages/76/65/21b3bc86aac7b8f2862db1e808f1ea22b028e30a225a34a5ede9bf8678f2/$sdist" -o "$sdist"
  echo "784db1dcdab56bf0517743e746dfb0f885fc68d948aba86eeec2cba234bdf1c0  $sdist" | sha256sum -c -
  sha256sum "$sdist" >> "$report"
  echo "NumPy sdist build: -Dblas=none -Dlapack=none" >> "$report"
  python -m pip wheel --no-cache-dir --no-deps --no-binary=numpy \
    -Csetup-args=-Dblas=none -Csetup-args=-Dlapack=none -Ccompile-args=-j4 -w raw "$sdist"
  for wheel in raw/*.whl; do
    auditwheel repair --plat "$platform" --only-plat -w "$output" "$wheel"
  done
  test -s "$output/livekit-1.4.0-py3-none-$platform.whl"
  test -s "$output/numpy-2.3.5-cp312-cp312-$platform.whl"
  for wheel in "$output"/*.whl; do
    auditwheel show "$wheel" >> "$report" 2>&1
  done
  # Ensure the final wheel still carries the exact library compiled above.
  unzip -p "$output/livekit-1.4.0-py3-none-$platform.whl" livekit/rtc/resources/liblivekit_ffi.so \
    | cmp - "$sdk/livekit/rtc/resources/liblivekit_ffi.so"
  (cd verified && sha256sum wheelhouse/*.whl > wheelhouse/SHA256SUMS)
}

# Run before installing binutils, so the real slim runtime must load the FFI.
verify_bookworm() {
  cd verified
  sha256sum -c wheelhouse/SHA256SUMS
  python -m pip install --disable-pip-version-check --no-cache-dir --no-deps \
    --only-binary=:all: -r ../smoke.lock
  python -m pip install --no-index --no-cache-dir --no-deps wheelhouse/*.whl
  python -m pip check
  python - <<'PY'
import asyncio
import sys
import livekit.rtc
import numpy

if sys.version_info[:2] != (3, 12) or numpy.__version__ != "2.3.5" or livekit.rtc.__version__ != "1.4.0":
    raise SystemExit("unexpected Python or wheel version")
numpy.testing.assert_allclose(numpy.linalg.solve([[2.0]], [6.0]), [3.0])

async def smoke():
    source = livekit.rtc.AudioSource(48000, 1)
    try:
        await source.capture_frame(livekit.rtc.AudioFrame.create(48000, 1, 480))
    finally:
        await source.aclose()

asyncio.run(asyncio.wait_for(smoke(), timeout=30))
print("PASS: CPython 3.12 slim-bookworm, numpy.linalg.solve, livekit.rtc.AudioSource(48000, 1), 10 ms frame")
PY
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends binutils
  python - "$forbidden" <<'PY'
from pathlib import Path
from zipfile import ZipFile
import hashlib
import re
import subprocess
import sys
import sysconfig

ban = re.compile(sys.argv[1].encode("ascii"), re.I)
# Only tool output contains formatted hex addresses such as 0x26480.
output_ban = re.compile(ban.pattern.replace(b"x264|x265", rb"(?<!\b0)x26[45]"), re.I)
root = Path(sysconfig.get_path("platlib"))
wheels = sorted(Path("wheelhouse").glob("*.whl"))
if len(wheels) != 2:
    raise SystemExit("expected exactly two wheels")
ffi = "livekit/rtc/resources/liblivekit_ffi.so"
for wheel in wheels:
    print("Wheel", wheel.name)
    count = 0
    with ZipFile(wheel) as archive:
        if archive.testzip() or len(set(archive.namelist())) != len(archive.namelist()):
            raise SystemExit("corrupt or duplicate zip member")
        if wheel.name.startswith("livekit-") and ffi not in archive.namelist():
            raise SystemExit("missing packaged FFI")
        for name in archive.namelist():
            # Same filename and raw-FFI gates as the bridge Dockerfile.
            if re.search(r"lib(gfortran|quadmath|avcodec|avformat|x264|x265)", name):
                raise SystemExit("unapproved native runtime in " + wheel.name)
            if name.endswith(".so") and "livekit_ffi" in name:
                binary = archive.read(name).lower()
                if any(marker in binary for marker in (b"ffmpeg", b"libavcodec", b"avcodec_")):
                    raise SystemExit("supply the approved audio-only LiveKit FFI")
            with archive.open(name) as member:
                elf = member.read(4) == b"\x7fELF"
            if not elf and not re.search(r"\.so(?:\.|$)", name):
                continue
            data = archive.read(name)
            path = root / name
            if not elf or path.read_bytes() != data:
                raise SystemExit("invalid or mismatched native file " + name)
            count += 1
            print(name, hashlib.sha256(data).hexdigest())
            if ban.search(name.encode()) or ban.search(data):
                raise SystemExit("forbidden native marker in " + name)
            for command in (["readelf", "-d", "--wide"], ["readelf", "-Ws"], ["ldd"]):
                result = subprocess.check_output([*command, path], stderr=subprocess.STDOUT)
                if match := output_ban.search(result):
                    raise SystemExit(f"forbidden marker {match.group()!r} in {command} output for {name}")
                if not result or (command[0] == "ldd" and b"not found" in result.lower()):
                    raise SystemExit(f"invalid {command} output for {name}")
                if "-Ws" not in command:
                    print(" ".join(command), result.decode(), sep="\n")
            if name == ffi and b"livekit_ffi_request" not in data:
                raise SystemExit("missing FFI entry point")
    if not count:
        raise SystemExit("wheel without native libraries")
    print(f"PASS: {count} ELF files, archive bytes, dynamic links and symbols, zero forbidden matches")
PY
}

main() {
  local bridge=infra/live-meetings/bridge
  local lock=$bridge/requirements.lock
  if [[ ${LIVEKIT_VERSION:-1.4.0} != 1.4.0 || ${NUMPY_VERSION:-2.3.5} != 2.3.5 ]] ||
     [[ $(grep '^livekit==' "$lock") != livekit==1.4.0 || $(grep '^numpy==' "$lock") != numpy==2.3.5 ]]; then
    echo "Only the reviewed livekit==1.4.0 and numpy==2.3.5 source pins are supported" >&2
    exit 1
  fi
  [[ $(uname -sm) == 'Linux x86_64' ]]
  local python_rev=3fd902169b34dc49590767fff791cc5b27139066
  local rust_rev=505e01afc625ccc18dd49ed6542d7afb8e74c772
  local webrtc_rev=02b23792db1a0b33902ef2a9fa6707c9b01e5966
  local depot_rev=2f9bc10799af5aeb4a0ed903742ad69bb1d0ef75
  local builder="quay.io/pypa/$platform" bookworm=python:3.12-slim-bookworm
  local temp=${RUNNER_TEMP:?Set RUNNER_TEMP to a fresh temporary directory}
  local work sbom
  test ! -e "$temp/bridge-wheels"
  work=$(mktemp -d "$temp/lk.XXXXXXXX")
  cp "$0" "$work/build.sh"
  grep -Ex '(aiofiles|protobuf|types-protobuf)==[0-9]+(\.[0-9]+)+' "$lock" > "$work/smoke.lock"
  test "$(wc -l < "$work/smoke.lock")" -eq 3
  cd "$work"
  mkdir -p "$output"
  sbom=$PWD/$report
  {
    echo "Bridge source ${GITHUB_SHA:-local}"
    echo "livekit/python-sdks rtc-v1.4.0 $python_rev"
    echo "livekit/rust-sdks gitlink $rust_rev"
    echo "webrtc-sdk/webrtc m150_release $webrtc_rev"
    echo "Chromium depot_tools $depot_rev"
    echo "Native deny list: $forbidden"
    sha256sum build.sh
    echo "Runtime dependencies for smoke test only"
    cat smoke.lock
  } > "$report"

  git clone --depth=1 --branch rtc-v1.4.0 https://github.com/livekit/python-sdks.git
  test "$(git -C python-sdks rev-parse HEAD)" = "$python_rev"
  test "$(git -C python-sdks rev-parse HEAD:livekit-rtc/rust-sdks)" = "$rust_rev"
  git -C python-sdks submodule update --init --depth=1 -- livekit-rtc/rust-sdks
  test "$(git -C "$rust" rev-parse HEAD)" = "$rust_rev"
  git -C "$rust" submodule update --init --depth=1
  git -C "$rust" submodule status >> "$report"
  configure_sources
  git -C "$rust" diff --check
  git -C "$rust" diff | sha256sum | sed 's/  -$/  upstream-source-changes/' >> "$report"
  build_webrtc

  for image in "$builder" "$bookworm"; do
    docker pull "$image"
    docker image inspect --format '{{index .RepoDigests 0}}' "$image" >> "$report"
  done
  local mount="/${work##*/}"
  docker run --rm -v "$work:$mount" -w "$mount" "$builder" bash build.sh manylinux
  docker run --rm -v "$work:$mount:ro" -w "$mount" "$bookworm" bash build.sh bookworm | tee -a "$report"
  (cd verified && sha256sum -c wheelhouse/SHA256SUMS)
  mv -T verified "$temp/bridge-wheels"
}

case ${1:-host} in
  host) main ;;
  manylinux) build_wheels ;;
  bookworm) verify_bookworm ;;
  *) exit 2 ;;
esac
