FROM node:22-bookworm-slim AS assets
WORKDIR /src
COPY AirBnb/frontend/package*.json ./
RUN npm ci
COPY AirBnb/frontend/ ./
RUN npm run build

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends imagemagick ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY AirBnb/backend/package*.json ./
RUN npm ci --omit=dev
COPY AirBnb/backend/ ./
COPY --from=assets /src/views /app/frontend/views
COPY --from=assets /src/public/output.css /app/frontend/public/output.css
COPY --from=assets /src/public/gallery.js /app/frontend/public/gallery.js
COPY --from=assets /src/public/discovery.js /app/frontend/public/discovery.js
COPY --from=assets /src/public/map.css /app/frontend/public/map.css
COPY --from=assets /src/public/design /app/frontend/public/design
ARG RELEASE_ID=development
ENV RELEASE_ID=$RELEASE_ID
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node","cluster.js"]
