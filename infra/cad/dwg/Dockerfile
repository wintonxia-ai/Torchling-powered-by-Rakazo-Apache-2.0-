# Both arguments must be independently audited, offline image@sha256 references.
ARG BUILD_IMAGE
ARG RUNTIME_IMAGE
FROM ${BUILD_IMAGE} AS build
COPY libredwg-0.15.tar.xz /build/
WORKDIR /build
RUN echo '0be320387464f1ef272cd0fdfe89ef3cebe2f9e01de53371a98e4baf6e7784ac  libredwg-0.15.tar.xz' | sha256sum -c - \
 && tar -xJf libredwg-0.15.tar.xz && cd libredwg-0.15 \
 && ./configure --disable-shared --enable-static --disable-bindings \
 && make -j2 && install -m 0555 programs/dwg2dxf /dwg2dxf
FROM ${RUNTIME_IMAGE}
COPY --from=build /dwg2dxf /usr/local/bin/dwg2dxf
COPY --chmod=0555 convert.sh /usr/local/bin/cad-dwg
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["/usr/local/bin/cad-dwg"]
