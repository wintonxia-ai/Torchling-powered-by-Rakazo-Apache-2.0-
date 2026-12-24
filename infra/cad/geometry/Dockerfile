# Approved matching CPU-only OCCT 7.8 SDK/runtime, IfcOpenShell optional.
ARG BUILD_IMAGE
ARG RUNTIME_IMAGE
FROM ${BUILD_IMAGE} AS build
COPY CMakeLists.txt *.cpp *.hpp /src/
RUN cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release \
 && cmake --build /build -j2
FROM ${RUNTIME_IMAGE}
COPY --from=build /build/cad-geometry /usr/local/bin/cad-geometry
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["/usr/local/bin/cad-geometry"]
