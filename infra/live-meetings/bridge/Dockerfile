# SPDX-License-Identifier: Apache-2.0
# Prepare on a trusted Linux x86_64 CPython 3.12 builder with C/C++ tools.
# Use the internal C fallback to exclude bundled Fortran runtimes. Use a
# fresh wheelhouse. Keep it outside version control and verify before import.
# pip wheel --no-cache-dir --no-deps --no-binary=numpy -Csetup-args=-Dblas=none -Csetup-args=-Dlapack=none numpy==2.3.5 -w wheelhouse
# grep -Ev '^(numpy|livekit)==' requirements.lock | pip wheel --no-deps --only-binary=:all: -r /dev/stdin -w wheelhouse
# Supply a reviewed livekit 1.4.0 wheel with matching native FFI built
# against WebRTC without FFmpeg (rtc_use_h264=false). Do not substitute a
# public binary wheel. Verify the full native SBOM, not just Python metadata.
# See github.com/livekit/rust-sdks/tree/main/webrtc-sys/libwebrtc.
# pip download --only-binary=:all: --no-deps silero-vad==6.3 -d wheelhouse
# sha256sum wheelhouse/*.whl > wheelhouse/SHA256SUMS
# Ship vetted wheels, trusted checksums and the base image to the offline builder.
# docker build --network=none -t torchling-live-meeting-bridge:1.0.0 .

FROM python:3.12-slim-bookworm AS build
WORKDIR /build
COPY requirements.lock .
COPY wheelhouse/ wheelhouse/
RUN sha256sum -c wheelhouse/SHA256SUMS && \
    echo "4ac390372ab796e13051684f3f61bb87e2ee49ed947626285f4d55a19e6a3b90  wheelhouse/silero_vad-6.3-py3-none-any.whl" | sha256sum -c -
RUN python - <<'PY'
from pathlib import Path
from zipfile import ZipFile
import re
for wheel in Path("wheelhouse").glob("*.whl"):
    with ZipFile(wheel) as archive:
        for name in archive.namelist():
            if re.search(r"lib(gfortran|quadmath|avcodec|avformat|x264|x265)", name):
                raise SystemExit("unapproved native runtime in " + wheel.name)
            if name.endswith(".so") and "livekit_ffi" in name:
                binary = archive.read(name).lower()
                if any(marker in binary for marker in (b"ffmpeg", b"libavcodec", b"avcodec_")):
                    raise SystemExit("supply the approved audio-only LiveKit FFI")
with ZipFile("wheelhouse/silero_vad-6.3-py3-none-any.whl") as archive:
    Path("silero_vad.onnx").write_bytes(archive.read("silero_vad/data/silero_vad.onnx"))
    Path("SILERO-LICENSE").write_bytes(archive.read("silero_vad-6.3.dist-info/licenses/LICENSE"))
PY
RUN python -m pip install --no-index --no-cache-dir --find-links=wheelhouse \
    --only-binary=:all: --target=/opt/site -r requirements.lock

FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/opt/site:/opt/bridge \
    OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
WORKDIR /opt/bridge
COPY --from=build /opt/site /opt/site
COPY --from=build /build/silero_vad.onnx /build/SILERO-LICENSE ./
COPY src/bridge/ ./bridge/
USER 10001:10001
RUN python -c "from bridge.server import SileroModel; SileroModel('silero_vad.onnx').detector()(bytes(1024))"
EXPOSE 7890
CMD ["python", "-m", "bridge.server"]
