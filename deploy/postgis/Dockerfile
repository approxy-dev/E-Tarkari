# E-Tarkari production database image.
#
# Why not postgis/postgis:16-3.4 directly? That image is published for
# amd64 only, so it cannot pull on the ARM64 Oracle Always Free VM
# (VM.Standard.A1.Flex) chosen for the free pilot — the deploy would
# fail at `docker compose pull` with "no match for platform in
# manifest". The official postgres image is multi-arch, and the PGDG
# apt repository it already configures ships arm64 PostGIS packages,
# so we install the same PostGIS 3 binaries on top of postgres:16.
# This also keeps amd64 hosts working unchanged.
#
# Extensions are NOT created here: the one-shot `bootstrap` service
# creates postgis/citext/pg_trgm with the right ownership and grants
# (see docker-compose.prod.yml). This image only provides binaries.
FROM postgres:16-bookworm

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      postgresql-16-postgis-3 \
      postgresql-16-postgis-3-scripts \
 && rm -rf /var/lib/apt/lists/*
