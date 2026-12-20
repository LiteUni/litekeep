# Builds all the images for a single architecture in one BuildKit session so
# that the stages they share (deps install, app builds, monolith, ...) are only
# built once.
#
# Usage: ARCH=amd64 docker buildx bake -f docker/docker-bake.hcl --push

variable "ARCH" {
  default = "amd64"
}

variable "RELEASE" {
  default = ""
}

variable "SERVER_VERSION" {
  default = "nightly"
}

variable "CACHE_REPO" {
  default = "ghcr.io/liteuni/litekeep-build-cache"
}

function "tags" {
  params = [repos]
  result = flatten([
    for repo in repos : RELEASE == ""
    ? ["${repo}:latest-${ARCH}"]
    : ["${repo}:${RELEASE}-${ARCH}", "${repo}:release-${ARCH}"]
  ])
}

function "cache_from" {
  params = [name]
  result = ["type=registry,ref=${CACHE_REPO}:${name}-${ARCH}"]
}

function "cache_to" {
  params = [name]
  result = ["type=registry,mode=max,ref=${CACHE_REPO}:${name}-${ARCH}"]
}

group "default" {
  targets = ["web", "workers", "cli", "mcp", "aio"]
}

target "_common" {
  context    = "."
  dockerfile = "docker/Dockerfile"
  platforms  = ["linux/${ARCH}"]
  args = {
    SERVER_VERSION = SERVER_VERSION
  }
}

target "web" {
  inherits   = ["_common"]
  target     = "web"
  tags       = tags(["ghcr.io/liteuni/litekeep-web"])
  cache-from = cache_from("web")
  cache-to   = cache_to("web")
}

target "workers" {
  inherits   = ["_common"]
  target     = "workers"
  tags       = tags(["ghcr.io/liteuni/litekeep-workers"])
  cache-from = cache_from("workers")
  cache-to   = cache_to("workers")
}

target "cli" {
  inherits   = ["_common"]
  target     = "cli"
  tags       = tags(["ghcr.io/liteuni/litekeep-cli"])
  cache-from = cache_from("cli")
  cache-to   = cache_to("cli")
}

target "mcp" {
  inherits   = ["_common"]
  target     = "mcp"
  tags       = tags(["ghcr.io/liteuni/litekeep-mcp"])
  cache-from = cache_from("mcp")
  cache-to   = cache_to("mcp")
}

target "aio" {
  inherits   = ["_common"]
  target     = "aio"
  tags       = tags(["ghcr.io/liteuni/litekeep"])
  cache-from = cache_from("aio")
  cache-to   = cache_to("aio")
}
