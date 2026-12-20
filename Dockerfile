FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN bash bundle.sh

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/* && mkdir /data && chown node:node /data
WORKDIR /studio
COPY --from=build /src/web web
COPY --from=build /src/worker.cjs .
ENV DATA_DIR=/data FFMPEG=/usr/bin/ffmpeg
VOLUME /data
USER node
EXPOSE 8080
ENTRYPOINT ["node","worker.cjs"]
